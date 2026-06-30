/// <reference lib="es2022" />
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import { def, refs, relation, schema, serialize, validate } from "./src";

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

const zed = serialize(authz);
const diagnostics = validate(authz);

const h = authz.helpers();
const user = h.user("user_123");
const role = h.role("role_admin");
const credential = h.credential("cred_456");

credential.owner.add(user);
credential.shared.add(h.user.all());
h.shop_provider("stripe").view_grantee.add(role.assignee);
const permAsk = credential.view_data.ask(user);
console.log(permAsk)
console.log(zed, diagnostics);
