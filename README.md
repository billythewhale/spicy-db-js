# spicedb-schema-js

Zero-runtime-dependency TypeScript helpers for building SpiceDB schemas and deriving typed runtime helper intents from them.

The core idea: write the schema once, then use that same schema to produce `.zed` text and app-level relationship / permission-check objects.

## Install

```sh
npm install spicedb-schema-js
```

## Define a schema

```ts
import { def, refs, relation, schema, serialize, validate } from "spicedb-schema-js";

const userOrRoleAssignee = refs((t) => [t.user, t.role.assignee] as const);

const authz = schema({
  user: def(),

  role: def({
    relations: ({ t }) => ({
      assignee: relation(t.user),
    }),
  }),

  credential: def({
    relations: ({ t }) => ({
      provider_binding: relation(t.shop_provider),
      shared: relation(t.user.all()),
      owner: relation(t.user),
    }),
    permissions: ({ r }) => ({
      view_data: r.shared.or(r.owner.and(r.provider_binding.view)),
      edit: r.shared.or(r.owner.and(r.provider_binding.edit)),
      disconnect: r.owner.or(r.provider_binding.connect),
    }),
  }),

  shop_provider: def({
    relations: ({ t }) => ({
      view_grantee: relation(...userOrRoleAssignee(t)),
      edit_grantee: relation(...userOrRoleAssignee(t)),
      connect_grantee: relation(...userOrRoleAssignee(t)),
    }),
    permissions: ({ r }) => ({
      view: r.view_grantee,
      edit: r.edit_grantee,
      connect: r.connect_grantee,
    }),
  }),
});
```

`t` is the typed type-reference registry:

```ts
relation(t.user);          // user
relation(t.user.all());    // user:*
relation(t.role.assignee); // role#assignee
```

`r` is the current definition's relation/permission expression registry:

```ts
r.shared.or(r.owner.and(r.provider_binding.view)); // shared + (owner & provider_binding->view)
r.owner.sub(r.shared);                             // owner - shared
```

## Serialize to `.zed`

```ts
const zed = serialize(authz);
```

Output:

```zed
definition user {}

definition role {
	relation assignee: user
}

definition credential {
	relation provider_binding: shop_provider
	relation shared: user:*
	relation owner: user
	permission view_data = shared + (owner & provider_binding->view)
	permission edit = shared + (owner & provider_binding->edit)
	permission disconnect = owner + provider_binding->connect
}

definition shop_provider {
	relation view_grantee: user | role#assignee
	relation edit_grantee: user | role#assignee
	relation connect_grantee: user | role#assignee
	permission view = view_grantee
	permission edit = edit_grantee
	permission connect = connect_grantee
}
```

## Validate

```ts
const diagnostics = validate(authz);
```

Diagnostics are plain objects:

```ts
type Diagnostic = {
  severity: "error" | "warning";
  message: string;
  path: string;
};
```

## Use helpers in app code

```ts
const h = authz.helpers();

const user = h.user("user_123");
const role = h.role("role_admin");
const credential = h.credential("cred_456");

credential.owner.add(user);
credential.shared.add(h.user.all());
h.shop_provider("stripe").view_grantee.add(role.assignee);
credential.view_data.ask(user);
```

These calls do not talk to SpiceDB. They return intent objects your app can bind to whatever client it uses.

```ts
credential.owner.add(user);
// {
//   op: "relationship.add",
//   resource: { type: "credential", id: "cred_456" },
//   relation: "owner",
//   subject: { type: "user", id: "user_123" }
// }

credential.view_data.ask(user);
// {
//   op: "permission.check",
//   resource: { type: "credential", id: "cred_456" },
//   permission: "view_data",
//   subject: { type: "user", id: "user_123" }
// }
```

## Testing helper

`spicedb-schema-js/testing` gives you a tiny in-memory evaluator for tests. It consumes the same relationship and permission intent objects your app code uses.

```ts
import { mockAuthz } from "spicedb-schema-js/testing";

const acl = mockAuthz(authz);
const h = authz.helpers();

const user = h.user("user_123");
const role = h.role("role_admin");
const poem = h.poem("ynwa");

acl.write(role.assignee.add(user));
acl.write(poem.viewer.add(role.assignee));

acl.check(poem.view.ask(user)); // true
```

It supports direct relations, subject sets, wildcards, unions, intersections, exclusions, and arrows. It is for tests, not a SpiceDB replacement.

## Compatibility API

The older callback builder still exists:

```ts
import { defineSchema } from "spicedb-schema-js";

const oldStyle = defineSchema((s) => {
  s.definition("user");
  s.definition("document", (d) => {
    d.relation("viewer", (t) => t.type("user"));
    d.permission("view", (e) => e.rel("viewer"));
  });
});
```
