import { def, refs, relation, schema, serialize, validate, type PermissionIntent, type RelationshipIntent } from "./src";

const userOrRoleAssignee = refs((t) => [t.user, t.role.assignee] as const);
const shopBuiltinGrantee = refs((t) => [
  ...userOrRoleAssignee(t),
  t.shop.builtin_owner,
  t.shop.builtin_admin,
  t.shop.builtin_marketer,
  t.shop.builtin_creative,
  t.shop.builtin_finance,
  t.shop.builtin_viewer,
] as const);

const delegated = (grantee: string, delegate: string) => ({ r }: { r: Record<string, any> }) => r[grantee].and(r[delegate]);

const mySchema = schema({
  user: def(),

  role: def({
    relations: ({ t }) => ({ assignee: relation(t.user) }),
  }),

  partner_account: def({
    relations: ({ t }) => ({
      member: relation(...userOrRoleAssignee(t)),
      legacy_owner_grantee: relation(...userOrRoleAssignee(t)),
      legacy_admin_grantee: relation(...userOrRoleAssignee(t)),
      legacy_member_grantee: relation(...userOrRoleAssignee(t)),
    }),
    permissions: ({ r }) => ({
      legacy_owner: r.legacy_owner_grantee,
      legacy_admin: r.legacy_owner.or(r.legacy_admin_grantee),
      legacy_member: r.legacy_admin.or(r.legacy_member_grantee),
    }),
  }),

  partner_shop_access: def({
    relations: ({ t }) => ({
      access_grantee: relation(t.partner_account.member),
      access_delegate: relation(...userOrRoleAssignee(t)),
      store_details_view_grantee: relation(t.partner_account.member),
      store_details_view_delegate: relation(...userOrRoleAssignee(t)),
      store_details_edit_grantee: relation(t.partner_account.member),
      store_details_edit_delegate: relation(...userOrRoleAssignee(t)),
    }),
    permissions: ({ r }) => ({
      access: r.access_grantee.and(r.access_delegate),
      store_details_view_explicit: r.store_details_view_grantee.and(r.store_details_view_delegate),
      store_details_edit: r.store_details_edit_grantee.and(r.store_details_edit_delegate),
      store_details_view: r.access.and(r.store_details_view_explicit).or(r.store_details_edit),
    }),
  }),

  partner_shop_integration_domain: def({
    relations: ({ t }) => ({
      partner_shop: relation(t.partner_shop_access),
      view_grantee: relation(t.partner_account.member),
      view_delegate: relation(...userOrRoleAssignee(t)),
      edit_grantee: relation(t.partner_account.member),
      edit_delegate: relation(...userOrRoleAssignee(t)),
      connect_grantee: relation(t.partner_account.member),
      connect_delegate: relation(...userOrRoleAssignee(t)),
    }),
    permissions: ({ r }) => ({
      view: r.partner_shop.access.and(r.view_grantee, r.view_delegate),
      edit: r.partner_shop.access.and(r.edit_grantee, r.edit_delegate),
      connect: r.partner_shop.access.and(r.connect_grantee, r.connect_delegate),
    }),
  }),

  shop: def({
    relations: ({ t }) => ({
      partner_binding: relation(t.partner_shop_access),
      accessor: relation(...userOrRoleAssignee(t)),
      store_details_viewer: relation(...userOrRoleAssignee(t)),
      store_details_editor: relation(...userOrRoleAssignee(t)),
      builtin_owner: relation(...userOrRoleAssignee(t)),
      builtin_admin: relation(...userOrRoleAssignee(t)),
      builtin_marketer: relation(...userOrRoleAssignee(t)),
      builtin_creative: relation(...userOrRoleAssignee(t)),
      builtin_finance: relation(...userOrRoleAssignee(t)),
      builtin_viewer: relation(...userOrRoleAssignee(t)),
    }),
    permissions: ({ r }) => ({
      access_direct: r.accessor.or(r.builtin_owner, r.builtin_admin, r.builtin_marketer, r.builtin_creative, r.builtin_finance, r.builtin_viewer),
      access_partner_raw: r.partner_binding.access,
      access_partner_only: r.access_partner_raw.sub(r.access_direct),
      access: r.access_direct.or(r.access_partner_only),
      store_details_view_direct: r.access_direct.and(r.store_details_viewer).or(r.store_details_editor, r.builtin_owner, r.builtin_admin, r.builtin_marketer, r.builtin_creative, r.builtin_finance),
      store_details_view_partner_raw: r.partner_binding.store_details_view,
      store_details_view_partner_only: r.store_details_view_partner_raw.sub(r.access_direct),
      store_details_view: r.store_details_view_direct.or(r.store_details_view_partner_only),
    }),
  }),

  shop_integration_domain: def({
    relations: ({ t }) => ({
      shop: relation(t.shop),
      partner_binding: relation(t.partner_shop_integration_domain),
      view_grantee: relation(...shopBuiltinGrantee(t)),
      edit_grantee: relation(...shopBuiltinGrantee(t)),
      connect_grantee: relation(...shopBuiltinGrantee(t)),
    }),
    permissions: ({ r }) => ({
      view_direct: r.shop.access_direct.and(r.view_grantee).or(r.edit_grantee),
      view_partner: r.partner_binding.view.sub(r.shop.access_direct),
      view: r.view_direct.or(r.view_partner),
      edit_direct: r.shop.access_direct.and(r.edit_grantee),
      edit_partner: r.partner_binding.edit.sub(r.shop.access_direct),
      edit: r.edit_direct.or(r.edit_partner),
      connect_direct: r.shop.access_direct.and(r.connect_grantee),
      connect_partner: r.partner_binding.connect.sub(r.shop.access_direct),
      connect: r.connect_direct.or(r.connect_partner),
    }),
  }),

  shop_provider: def({
    relations: ({ t }) => ({
      shop: relation(t.shop),
      domain: relation(t.shop_integration_domain),
      view_grantee: relation(...userOrRoleAssignee(t)),
      edit_grantee: relation(...userOrRoleAssignee(t)),
      connect_grantee: relation(...userOrRoleAssignee(t)),
    }),
    permissions: ({ r }) => ({
      view: r.domain.view.or(r.shop.access.and(r.view_grantee).or(r.edit_grantee)),
      edit: r.domain.edit.or(r.shop.access.and(r.edit_grantee)),
      connect: r.domain.connect.or(r.shop.access.and(r.connect_grantee)),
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
      manage_connection: r.shared.or(r.owner.and(r.provider_binding.connect)),
      disconnect: r.owner.or(r.provider_binding.connect),
    }),
  }),

  integration: def({
    relations: ({ t }) => ({
      provider_binding: relation(t.shop_provider),
      shared: relation(t.user.all()),
      owner: relation(t.user),
    }),
    permissions: ({ r }) => ({
      view_data: r.shared.or(r.owner.and(r.provider_binding.view)),
      edit: r.shared.or(r.owner.and(r.provider_binding.edit)),
      manage_connection: r.shared.or(r.owner.and(r.provider_binding.connect)),
      disconnect: r.owner.or(r.provider_binding.connect),
    }),
  }),
});

const { user, role, partner_account, partner_shop_access, partner_shop_integration_domain, ...h } = mySchema.helpers();

const alice = user("user_alice");
const adminRole = role("role_admin");
const partner = partner_account("partner_lfc");
const partnerShop = partner_shop_access("partner_shop_anfield");
const partnerDomain = partner_shop_integration_domain("partner_domain_stripe");
const someShop = h.shop("shop_anfield");
const shopDomain = h.shop_integration_domain("domain_stripe_anfield");
const provider = h.shop_provider("provider_stripe_anfield");
const credential = h.credential("credential_stripe_secret");

const relationshipWrites = [
  adminRole.assignee.add(alice),
  partner.member.add(adminRole.assignee),
  partnerShop.access_grantee.add(partner.member),
  partnerShop.access_delegate.add(alice),
  partnerDomain.partner_shop.add(partnerShop),
  partnerDomain.connect_grantee.add(partner.member),
  partnerDomain.connect_delegate.add(adminRole.assignee),
  someShop.partner_binding.add(partnerShop),
  someShop.builtin_admin.add(adminRole.assignee),
  shopDomain.shop.add(someShop),
  shopDomain.partner_binding.add(partnerDomain),
  shopDomain.connect_grantee.add(someShop.builtin_admin),
  provider.shop.add(someShop),
  provider.domain.add(shopDomain),
  credential.owner.add(alice),
  credential.provider_binding.add(provider),
  credential.shared.add(user.all()),
] satisfies RelationshipIntent[];

const permissionChecks = [
  credential.view_data.ask(alice),
  credential.manage_connection.ask(adminRole.assignee),
  someShop.store_details_view.ask(alice),
  provider.connect.ask(adminRole.assignee),
] satisfies PermissionIntent[];

const subject = ({ type, id, relation, wildcard }: RelationshipIntent["subject"] | PermissionIntent["subject"]) =>
  wildcard ? `${type}:*` : `${type}:${id}${relation ? `#${relation}` : ""}`;

const relationshipTuple = ({ resource, relation, subject: who }: RelationshipIntent) =>
  `${resource.type}:${resource.id}#${relation}@${subject(who)}`;

const checkTuple = ({ resource, permission, subject: who }: PermissionIntent) =>
  `check ${resource.type}:${resource.id}#${permission}@${subject(who)}`;

const diagnostics = validate(mySchema);
const zed = serialize(mySchema);

console.log("--- .zed schema ---\n" + zed);
console.log("--- relationship writes ---\n" + relationshipWrites.map(relationshipTuple).join("\n"));
console.log("--- permission checks ---\n" + permissionChecks.map(checkTuple).join("\n"));
console.log("--- diagnostics ---\n" + JSON.stringify(diagnostics, null, 2));
