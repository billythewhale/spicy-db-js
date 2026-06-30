# spicedb-schema-js

Zero-runtime-dependency TypeScript helpers for building, serializing, and using SpiceDB schemas.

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
      shared: relation(t.user.all()),
      owner: relation(t.user),
    }),
    permissions: ({ r }) => ({
      view_data: r.shared.or(r.owner),
    }),
  }),

  shop_provider: def({
    relations: ({ t }) => ({
      view_grantee: relation(...userOrRoleAssignee(t)),
    }),
  }),
});

const zed = serialize(authz);
const diagnostics = validate(authz);

const h = authz.helpers();
const user = h.user("user_123");
const role = h.role("role_admin");
const credential = h.credential("cred_456");

credential.owner.add(user);
credential.shared.add(h.user.all());
h.shop_provider("stripe").view_grantee.add(role.assignee);
credential.view_data.ask(user);
```

The helper calls return plain intent objects; your app binds those to Authzed/SpiceDB I/O.
