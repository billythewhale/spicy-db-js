import { def, refs, relation, schema } from "../src";

const userOrRoleAssignee = refs((t) => [t.user, t.role.assignee] as const);

const authz = schema({
  user: def(),
  role: def({
    relations: ({ t }) => ({ assignee: relation(t.user) }),
  }),
  credential: def({
    relations: ({ t }) => ({
      shared: relation(t.user.all()),
      owner: relation(t.user),
    }),
    permissions: ({ r }) => ({ view_data: r.shared.or(r.owner) }),
  }),
  shop_provider: def({
    relations: ({ t }) => ({ view_grantee: relation(...userOrRoleAssignee(t)) }),
  }),
});

const h = authz.helpers();

h.credential("cred").owner.add(h.user("bill"));
h.credential("cred").shared.add(h.user.all());
h.shop_provider("stripe").view_grantee.add(h.role("admin").assignee);
h.credential("cred").view_data.ask(h.user("bill"));

// @ts-expect-error no such relation
h.credential("cred").ownerr;

// @ts-expect-error no such permission
h.credential("cred").vieww_data.ask(h.user("bill"));
