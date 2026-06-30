const assert = require("node:assert/strict");
const test = require("node:test");
const { defineSchema, def, refs, relation, schema: makeSchema, serialize, validate } = require("../dist");

test("serializes definitions, relations, permissions, arrows, nil, docs", () => {
  const schema = {
    definitions: [
      { kind: "definition", name: "poet", relations: [], permissions: [] },
      {
        kind: "definition",
        prefix: "lfc",
        name: "document",
        doc: "Liverpool poems archive",
        relations: [
          { kind: "relation", name: "parent", allowedTypes: [{ objectType: "lfc/document" }] },
          {
            kind: "relation",
            name: "viewer",
            doc: "the people who can read",
            allowedTypes: [
              { objectType: "poet" },
              { objectType: "poet", wildcard: true },
              { objectType: "lfc/document", subrelation: "viewer" },
            ],
          },
          { kind: "relation", name: "banned", allowedTypes: [{ objectType: "poet" }] },
        ],
        permissions: [
          {
            kind: "permission",
            name: "view",
            expr: {
              kind: "exclusion",
              left: {
                kind: "union",
                left: { kind: "ref", name: "viewer" },
                right: { kind: "arrow", left: "parent", right: "view" },
              },
              right: { kind: "ref", name: "banned" },
            },
          },
          { kind: "permission", name: "noop", expr: { kind: "nil" } },
        ],
      },
    ],
  };

  assert.equal(
    serialize(schema),
    `definition poet {}

/** Liverpool poems archive */
definition lfc/document {
\trelation parent: lfc/document
\t/** the people who can read */
\trelation viewer: poet | poet:* | lfc/document#viewer
\trelation banned: poet
\tpermission view = (viewer + parent->view) - banned
\tpermission noop = nil
}
`,
  );
});

test("parenthesizes right-nested exclusions", () => {
  assert.equal(
    serialize({
      definitions: [
        {
          kind: "definition",
          name: "club",
          relations: [
            { kind: "relation", name: "kop", allowedTypes: [{ objectType: "poet" }] },
            { kind: "relation", name: "doubter", allowedTypes: [{ objectType: "poet" }] },
            { kind: "relation", name: "blue", allowedTypes: [{ objectType: "poet" }] },
          ],
          permissions: [
            {
              kind: "permission",
              name: "sing",
              expr: {
                kind: "exclusion",
                left: { kind: "ref", name: "kop" },
                right: {
                  kind: "exclusion",
                  left: { kind: "ref", name: "doubter" },
                  right: { kind: "ref", name: "blue" },
                },
              },
            },
          ],
        },
      ],
    }),
    `definition club {
\trelation kop: poet
\trelation doubter: poet
\trelation blue: poet
\tpermission sing = kop - (doubter - blue)
}
`,
  );
});

test("builder creates serializable schema", () => {
  const schema = defineSchema((s) => {
    s.definition("poet");
    s.definition("club", (d) => {
      d.relation("supporter", (t) => t.type("poet"));
      d.permission("sing", (e) => e.rel("supporter"));
    });
  });

  assert.equal(
    serialize(schema),
    `definition poet {}

definition club {
\trelation supporter: poet
\tpermission sing = supporter
}
`,
  );
});

test("object schema emits AST and typed-helper intent objects", () => {
  const userOrRoleAssignee = refs((t) => [t.user, t.role.assignee]);
  const authz = makeSchema({
    user: def(),
    role: def({
      relations: ({ t }) => ({ assignee: relation(t.user) }),
    }),
    credential: def({
      relations: ({ t }) => ({
        provider_binding: relation(t.shop_provider),
        shared: relation(t.user.all()),
        owner: relation(t.user),
      }),
      permissions: ({ r }) => ({
        view_data: r.shared.or(r.owner.and(r.provider_binding.view)),
      }),
    }),
    shop_provider: def({
      relations: ({ t }) => ({ view_grantee: relation(...userOrRoleAssignee(t)) }),
      permissions: ({ r }) => ({ view: r.view_grantee }),
    }),
  });

  assert.equal(
    serialize(authz),
    `definition user {}

definition role {
\trelation assignee: user
}

definition credential {
\trelation provider_binding: shop_provider
\trelation shared: user:*
\trelation owner: user
\tpermission view_data = shared + (owner & provider_binding->view)
}

definition shop_provider {
\trelation view_grantee: user | role#assignee
\tpermission view = view_grantee
}
`,
  );

  const h = authz.helpers();
  const user = h.user("shankly");
  const role = h.role("manager");
  const credential = h.credential("poem-api-key");

  assert.deepEqual(credential.owner.add(user), {
    op: "relationship.add",
    resource: { type: "credential", id: "poem-api-key" },
    relation: "owner",
    subject: { type: "user", id: "shankly" },
  });
  assert.deepEqual(h.shop_provider("stripe").view_grantee.add(role.assignee), {
    op: "relationship.add",
    resource: { type: "shop_provider", id: "stripe" },
    relation: "view_grantee",
    subject: { type: "role", id: "manager", relation: "assignee" },
  });
  assert.deepEqual(credential.shared.add(h.user.all()), {
    op: "relationship.add",
    resource: { type: "credential", id: "poem-api-key" },
    relation: "shared",
    subject: { type: "user", wildcard: true },
  });
  assert.deepEqual(credential.view_data.ask(user), {
    op: "permission.check",
    resource: { type: "credential", id: "poem-api-key" },
    permission: "view_data",
    subject: { type: "user", id: "shankly" },
  });
});

test("validation reports structural errors and allows external refs as warnings", () => {
  const schema = {
    definitions: [
      {
        kind: "definition",
        name: "club",
        relations: [
          { kind: "relation", name: "supporter", allowedTypes: [] },
          { kind: "relation", name: "supporter", allowedTypes: [{ objectType: "poet" }] },
          { kind: "relation", name: "captain", allowedTypes: [{ objectType: "club", wildcard: true, subrelation: "supporter" }] },
        ],
        permissions: [
          { kind: "permission", name: "supporter", expr: { kind: "ref", name: "ghost" } },
          { kind: "permission", name: "see", expr: { kind: "arrow", left: "captain", right: "supporter" } },
        ],
      },
    ],
  };

  const diagnostics = validate(schema, { allowExternalRefs: true });
  assert.deepEqual(
    diagnostics.map((d) => [d.severity, d.message]),
    [
      ["error", "Duplicate relation/permission name: supporter"],
      ["error", "supporter must allow at least one type"],
      ["error", "TypeRef cannot be both wildcard and subrelation"],
      ["warning", "External object type poet"],
      ["error", "Unknown reference ghost"],
      ["warning", "Arrow right side supporter is a relation; prefer a permission"],
    ],
  );
});
