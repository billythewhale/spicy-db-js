# SpiceDB Schema Builder — Implementation Plan

A zero-dependency TypeScript library that holds a SpiceDB schema as an in-memory
model and emits valid SpiceDB Schema Language (`.zed`) as a side effect. Authoring
direction only: **model → text**. We are not parsing `.zed`, and we are not a client.

---

## 0. Goals & non-goals

**Goals**
- A typed in-memory AST for the full SpiceDB schema grammar.
- An ergonomic fluent builder on top of the AST.
- A deterministic serializer: same model → byte-identical output, every time.
- A standalone validation/lint pass (not coupled to serialization).
- Round-trip correctness verified against a real SpiceDB compiler in CI.

**Non-goals**
- No `.zed` parser. (If we ever want round-trip-in, we lean on `@schoolai/spicedb-zed-schema-parser`, not our own lexer.)
- No CEL parsing/validation. Caveat bodies are opaque strings we pass through verbatim.
- No gRPC, no relationship writes, no permission checks. That's `@authzed/authzed-node`'s job.

**Hard constraint:** the core package has zero runtime dependencies. That's the entire
reason this thing exists instead of us shrugging and using someone else's release cadence.
Anything that needs Node (shelling out to `spicedb`/`zed`) lives behind a separate subpath
export so the core stays isomorphic.

---

## 1. Grammar coverage (the spec the agent must hit)

Every construct below must round-trip. This table *is* the acceptance criteria; if it
emits and a real SpiceDB instance accepts it, we're done.

| Construct | Example | Notes |
|---|---|---|
| Object type | `definition user {}` | empty body allowed |
| Namespaced type | `definition mygroup/user {}` | prefix `[a-z][a-z0-9_]*`, single `/` |
| Relation, single type | `relation viewer: user` | |
| Relation, type union | `relation viewer: user \| service_account` | `\|`-separated |
| Subrelation subject | `relation member: group#member` | `type#relation` |
| Wildcard subject | `relation viewer: user:*` | "all of type" |
| Caveated subject | `relation viewer: user with ip_allow` | `with <caveat>` binds one type ref |
| Caveated wildcard | `relation viewer: user:* with ip_allow` | verify still supported in target version |
| Mixed | `relation viewer: user \| user:* \| group#member with exp` | combinations of all the above |
| Permission | `permission view = viewer` | |
| Union | `permission view = viewer + editor` | `+` |
| Intersection | `permission view = viewer & active` | `&` |
| Exclusion | `permission view = viewer - banned` | `-` |
| Arrow | `permission view = parent->view` | LHS relation, RHS permission (recommended) or relation |
| Arrow `.any` | `permission view = parent.any(view)` | equivalent to `->`; newer functional form |
| Arrow `.all` | `permission view = parent.all(view)` | "all reachable" semantics |
| Nil | `permission noop = nil` | empty-set placeholder |
| Caveat | `caveat ip_allow(user_ip ipaddress, cidr string) { user_ip.in_cidr(cidr) }` | top-level; body is opaque CEL |
| Doc comments | `/** the people who can read */` | optional, attached to def/relation/permission |
| Line/block comments | `// ...`, `/* ... */` | optional pass-through on emit |

**Caveat parameter types** to support (verify against the current caveat type registry
before shipping — this list drifts): `any`, `bool`, `bytes`, `double`, `duration`, `int`,
`uint`, `string`, `timestamp`, `ipaddress`, `list<T>`, `map<T>`.

**Identifier rules**
- Names: `^[a-z][a-z0-9_]*$`. Definition names may carry one `prefix/` segment, same charset.
- Reserved words rejected as identifiers: `definition`, `caveat`, `relation`, `permission`,
  `with`, `nil`. (Verify the full reserved set against the target SpiceDB version; treat the
  list as data, not hardcoded scattered checks.)
- Length cap exists (~64 chars, verify). Enforce in validation, not the serializer.
- Within one definition, relation names and permission names share a namespace — **no collisions**.

---

## 2. Core model / AST

Discriminated unions, no classes in the AST layer (classes live in the builder). Everything
is a plain serializable object so the model can be snapshotted, diffed, and JSON-dumped.

```ts
export interface Schema {
  definitions: Definition[];
  caveats: Caveat[];
}

export interface Definition {
  kind: "definition";
  prefix?: string;          // namespace segment, no trailing slash
  name: string;
  doc?: string;
  relations: Relation[];
  permissions: Permission[];
}

export interface Relation {
  kind: "relation";
  name: string;
  doc?: string;
  allowedTypes: TypeRef[];  // non-empty; serialized join with " | "
}

export interface TypeRef {
  objectType: string;       // may include "prefix/name"
  subrelation?: string;     // "#member"
  wildcard?: boolean;       // ":*"  — mutually exclusive with subrelation
  caveat?: string;          // "with <caveat>"
}

export interface Permission {
  kind: "permission";
  name: string;
  doc?: string;
  expr: Expr;
}

export type Expr =
  | { kind: "ref"; name: string }                               // relation or permission name
  | { kind: "arrow"; left: string; right: string; fn?: "any" | "all" } // left.fn(right) / left->right
  | { kind: "union"; left: Expr; right: Expr }                  // +
  | { kind: "intersection"; left: Expr; right: Expr }           // &
  | { kind: "exclusion"; left: Expr; right: Expr }              // -
  | { kind: "nil" };

export interface Caveat {
  kind: "caveat";
  name: string;
  doc?: string;
  parameters: CaveatParam[];
  expression: string;       // raw CEL, passed through untouched
}

export interface CaveatParam {
  name: string;
  type: CaveatType;         // string union incl. "list<int>" style; keep as branded string
}
```

Notes for the agent:
- `arrow.fn === undefined` serializes as `left->right`; `"any"` as `left.any(right)`;
  `"all"` as `left.all(right)`. Default to `->` form on emit unless `fn` is set, to match
  canonical output.
- `TypeRef`: enforce `wildcard` and `subrelation` are not both set.
- Keep the AST dumb. No validation in constructors. Validation is a separate pass (§4).

---

## 3. Fluent builder

Thin, chainable layer that produces the AST. This is what humans actually touch. Insertion
order is preserved.

```ts
const schema = defineSchema((s) => {
  s.definition("user");

  s.definition("group", (d) => {
    d.relation("member", (t) => t.type("user").type("group", "member"));
  });

  s.caveat(
    "ip_allow",
    [["user_ip", "ipaddress"], ["cidr", "string"]],
    "user_ip.in_cidr(cidr)"
  );

  s.definition("document", (d) => {
    d.relation("parent", (t) => t.type("folder"));
    d.relation("viewer", (t) =>
      t.type("user").wildcard("user").type("group", "member").type("user", { caveat: "ip_allow" })
    );
    d.relation("banned", (t) => t.type("user"));

    d.permission("view", (e) =>
      e.sub(e.union(e.rel("viewer"), e.arrow("parent", "view")), e.rel("banned"))
    );
  });
});

const text = serialize(schema); // -> the .zed string
```

Expression builder `e` surface:
- `e.rel(name)`
- `e.arrow(left, right)` / `e.arrowAny(left, right)` / `e.arrowAll(left, right)`
- `e.union(a, b, ...rest)` / `e.and(a, b, ...)` / `e.sub(a, b)` — variadic folds into a left-leaning tree
- `e.nil()`

`TypeRefBuilder` `t` surface:
- `t.type(objectType, subrelation?)` and `t.type(objectType, { caveat })`
- `t.wildcard(objectType, { caveat? })`
- chainable; collects into `TypeRef[]`

Keep the builder side-effect free per call and return the finished `Schema` POJO. Don't
hide the AST — `serialize()`, `validate()`, and `lint()` all take the plain `Schema`.

---

## 4. Validation pass

Pure function `validate(schema): Diagnostic[]`. Separate from serialization so it can run in
an editor, a test, or a pre-commit hook. Errors vs warnings distinguished by severity.

**Errors (structural — SpiceDB will reject these):**
- Identifier fails `^[a-z][a-z0-9_]*$` (or prefix segment does).
- Reserved word used as a name.
- Duplicate definition name (incl. prefix) / duplicate caveat name.
- Relation/permission name collision within a definition.
- Empty `allowedTypes` on a relation.
- `TypeRef` with both `wildcard` and `subrelation`.
- Permission expression references a name not defined on *this* definition (for bare refs)
  or arrow LHS that isn't a relation on this definition.
- Arrow LHS is a permission, not a relation.
- Reference to a caveat that doesn't exist in `schema.caveats`.
- Reference to an object type / subrelation that doesn't exist in the schema.

**Warnings (lint — valid but smells):**
- Arrow RHS is a relation rather than a permission (SpiceDB docs recommend permission on the
  right for nested computation + readability).
- Unused relation (defined, never referenced by any permission or as an arrow target).
- Wildcard subject feeding a permission that's also used in an exclusion (common footgun).

Make the rule set a list of `(schema) => Diagnostic[]` functions so rules are independently
testable and the lint/error split is just a tag on each rule.

**Cross-schema escape hatch:** real deployments split schemas across modules, so "type
doesn't exist" must be downgradable to a warning via an option (`allowExternalRefs: true`).

---

## 5. Serializer

`serialize(schema, opts?): string`. Deterministic. This is the load-bearing component.

**Ordering**
- Default: insertion order for definitions and caveats; within a definition, **relations
  first, then permissions** (canonical SpiceDB convention), each in insertion order.
- Option `sort: "alpha"` for stable sorted output (useful for diffing generated schemas).

**Formatting**
- Tabs for indentation (matches the canonical Go generator). Option to switch to N spaces.
- Empty definition: `definition user {}` on one line.
- Non-empty: opening brace, newline, indented members, closing brace.
- One blank line between top-level blocks. Trailing newline at EOF.

**Type ref emission**
- `objectType` + optional `#subrelation` or `:*` + optional ` with <caveat>`.
- Join a relation's refs with ` | `.

**Expression emission — paren rules (get this right):**
- Do **not** rely on SpiceDB operator precedence. Emit explicit parentheses around any nested
  binary subexpression whose operator differs from its parent's operator. Same-operator
  associative chains (`a + b + c`) may stay flat. This produces output valid under every
  SpiceDB version regardless of how it resolves mixed-operator precedence — it's the cheap,
  correct move.
- `ref` → bare name. `nil` → `nil`. `arrow` → `left->right` (or `.any`/`.all` form).
- A left-leaning tree of unions serializes left-to-right with no redundant parens.

**Comments**
- If `doc` is set on a def/relation/permission/caveat and `opts.emitDocs !== false`, emit a
  `/** ... */` block immediately above it, indented to match.

---

## 6. Optional: type-safe references (Tier 2, do last)

Track declared relation/permission names in a builder type parameter so that
`e.rel("vieww")` is a compile error and arrow targets are checked against the referenced
type's members. Phantom-type accumulators on the builder generics. High value, high
complexity — **ship Tier 1 (runtime-validated) first** and treat this as a follow-up. Do not
let it block the runtime library.

---

## 7. Testing strategy

Three layers, in priority order:

1. **Golden files.** A corpus of hand-written `.zed` files covering every row in §1. Build
   the equivalent model in code, serialize, assert byte-equality against the golden. These
   double as documentation.

2. **Round-trip against real SpiceDB (the one that actually matters).** For each golden, feed
   the *emitted* text to a real compiler and assert it's accepted with zero errors. Two
   viable mechanisms:
   - Shell out to the `zed` CLI / `spicedb validate` against the generated file, **or**
   - Spin up SpiceDB in a Docker testcontainer (`datastoreEngine: memory`) and call
     `WriteSchema` via `@authzed/authzed-node`; assert no error.
   This lives in a Node-only test target, never in the core package's deps.

3. **Structural round-trip (property test).** model → serialize → parse back with
   `@schoolai/spicedb-zed-schema-parser` → normalize → assert structural equivalence to the
   original model. Catches serializer bugs the golden corpus misses. Dev dependency only.

Plus unit tests on `validate()`/`lint()`: one fixture per rule, positive and negative.

---

## 8. Packaging

- TypeScript, strict. Build with `tsup` → dual ESM/CJS + `.d.ts`. `exports` map with subpaths.
- `exports`:
  - `.` → core (model, builder, serialize, validate, lint). **Isomorphic, zero deps.**
  - `./verify` → Node-only helpers that shell out to `zed`/`spicedb` or drive a testcontainer.
    Keeps the dependency and the `child_process` import out of the browser path.
- No `child_process`, no `fs`, no Node globals in the core entry. Lint-enforce it.
- Ship source maps. Semver. Pin the SpiceDB version the grammar targets in the README and in
  a `TARGET_SPICEDB_VERSION` const, because the grammar moves (`.all`, caveat types, reserved
  words have all changed over time).

---

## 9. Milestones

1. **AST + serializer for the static core**: definitions, relations (all TypeRef variants),
   permissions (`+`/`-`/`&`/arrow/`nil`), paren rules. Golden corpus for these. No caveats yet.
2. **Caveats**: top-level blocks, params, `with` clauses on type refs. Extend corpus.
3. **Validation + lint** pass with the full rule set and the `allowExternalRefs` option.
4. **Real-SpiceDB round-trip** test target wired into CI.
5. **Fluent builder** over the now-proven AST.
6. **Structural round-trip** property tests via the SchoolAI parser.
7. **(Tier 2)** typed reference checking via builder generics.

Order matters: serializer correctness is proven against real SpiceDB *before* the ergonomic
builder gets layered on, so builder bugs and grammar bugs never get conflated.

---

## 10. Things to verify against the target SpiceDB version (don't trust this doc)

- Full reserved-word list and identifier length cap.
- Whether caveated wildcards (`type:* with caveat`) are still accepted.
- Current caveat type registry (esp. `list<T>`/`map<T>`/`ipaddress` spelling).
- `.any()` / `.all()` arrow availability and exact semantics.
- Whether `nil` is permitted everywhere we allow it.
- Canonical generator's exact whitespace (steal the formatting from
  `github.com/authzed/spicedb/pkg/schemadsl/generator` — it's the ground truth, and matching
  it makes diffs against `zed schema read` clean).

Pin a SpiceDB version, encode these as data/config, and let the round-trip test catch drift.
