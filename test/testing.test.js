const assert = require("node:assert/strict");
const test = require("node:test");
const { def, relation, schema } = require("../dist");
const { mockAuthz } = require("../dist/testing");

test("mockAuthz evaluates direct relations, subject sets, wildcards, arrows, and exclusions", () => {
  const authz = schema({
    user: def(),
    role: def({
      relations: ({ t }) => ({ assignee: relation(t.user) }),
    }),
    folder: def({
      relations: ({ t }) => ({ viewer: relation(t.user, t.role.assignee) }),
      permissions: ({ r }) => ({ view: r.viewer }),
    }),
    poem: def({
      relations: ({ t }) => ({
        parent: relation(t.folder),
        viewer: relation(t.user, t.role.assignee, t.user.all()),
        banned: relation(t.user),
      }),
      permissions: ({ r }) => ({
        view: r.viewer.or(r.parent.view).sub(r.banned),
      }),
    }),
  });

  const h = authz.helpers();
  const acl = mockAuthz(authz);

  const virgil = h.user("virgil");
  const milner = h.user("milner");
  const poets = h.role("poets");
  const folder = h.folder("kop-anthology");
  const poem = h.poem("ynwa");

  acl.write([
    poets.assignee.add(virgil),
    folder.viewer.add(poets.assignee),
    poem.parent.add(folder),
  ]);

  assert.equal(acl.check(poem.view.ask(virgil)), true);
  assert.equal(acl.check(poem.view.ask(milner)), false);

  acl.write(poem.viewer.add(h.user.all()));
  assert.equal(acl.check(poem.view.ask(milner)), true);

  acl.write(poem.banned.add(milner));
  assert.equal(acl.check(poem.view.ask(milner)), false);
  assert.equal(acl.has(poets.assignee.add(virgil)), true);
});
