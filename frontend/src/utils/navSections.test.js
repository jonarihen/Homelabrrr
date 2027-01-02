// Coverage for the sidebar's admin section model.
//
// The regression this guards: a user whose only grant was canManagePortForwards
// saw no Networking section at all, so the page they were delegated had no link
// anywhere in the UI. Sections are now derived from their links, and the tests
// below pin that invariant down for every permission combination.
//
// Run with:  node --test src/utils/navSections.test.js   (from frontend/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_ONLY, NAV_SECTIONS, adminRoutePermissions, makeCan, sectionIdForPath, visibleSections } from './navSections.js';

// Every granular permission the sidebar knows about, straight from the model.
const ALL_PERMS = [...new Set(
  NAV_SECTIONS.flatMap((s) => s.links.flatMap((l) => l.perms)),
)].filter((perm) => perm !== ADMIN_ONLY);

const shape = (sections) => sections.map((s) => [s.label, s.links.map((l) => l.label)]);
const canFrom = (user) => makeCan(user);
const user = (permissions, isAdmin = false) => ({ isAdmin, permissions });

test('a user whose ONLY permission is canManagePortForwards sees the Port forwards link', () => {
  const sections = visibleSections(canFrom(user({ canManagePortForwards: true })));
  assert.deepEqual(shape(sections), [['Networking', ['Port forwards']]]);
  assert.equal(sections[0].links[0].to, '/admin/port-forwarding');
});

test('a user with no permissions at all sees no admin sections', () => {
  assert.deepEqual(visibleSections(canFrom(user({}))), []);
  assert.deepEqual(visibleSections(canFrom(user({ canManageVlans: false, canManagePortForwards: 0 }))), []);
  assert.deepEqual(visibleSections(canFrom(undefined)), []);
  assert.deepEqual(visibleSections(canFrom(null)), []);
});

test('an admin sees every section and every link, admin-only children included', () => {
  const sections = visibleSections(canFrom(user({}, true)));
  assert.deepEqual(shape(sections), [
    ['VMs and hosts', ['Proxmox hosts', 'Templates', 'Assignments', 'Leases', 'Operations']],
    ['Networking', ['Networks', 'Network rules', 'Port forwards', 'Firewalls', 'Workflows', 'All websites']],
    ['Access', ['Members', 'Roles', 'Audit log']],
    ['Portal', ['Notifications', 'Energy data', 'Support payments']],
  ]);
});

test('admin-only links stay hidden from every granular grant', () => {
  // VM Leases and Notifications have no delegable permission — handing a
  // non-admin the full permission map must not surface them.
  const everything = Object.fromEntries(ALL_PERMS.map((perm) => [perm, true]));
  const sections = visibleSections(canFrom(user(everything)));
  const labels = sections.flatMap((s) => s.links.map((l) => l.label));
  assert.equal(labels.includes('Leases'), false);
  assert.equal(labels.includes('Notifications'), false);
  assert.equal(labels.includes('Energy data'), false);
  assert.equal(labels.includes('Support payments'), false);
  // ...but everything else is there, in order.
  assert.deepEqual(shape(sections), [
    ['VMs and hosts', ['Proxmox hosts', 'Templates', 'Assignments', 'Operations']],
    ['Networking', ['Networks', 'Network rules', 'Port forwards', 'Firewalls', 'Workflows', 'All websites']],
    ['Access', ['Members', 'Roles', 'Audit log']],
  ]);
});

test('makeCan: admins pass everything, non-admins only their own map', () => {
  const admin = makeCan(user({}, true));
  assert.equal(admin('canManageHosts'), true);
  assert.equal(admin(ADMIN_ONLY), true);

  const scoped = makeCan(user({ canManagePortForwards: true }));
  assert.equal(scoped('canManagePortForwards'), true);
  assert.equal(scoped('canManageFirewalls'), false);
  // A non-admin can never satisfy the admin-only sentinel, whatever their map says.
  assert.equal(scoped(ADMIN_ONLY), false);
  assert.equal(makeCan(user({ isAdmin: true }))(ADMIN_ONLY), false);
  assert.equal(makeCan(undefined)('canManageUsers'), false);
});

test('a bad or missing predicate hides everything rather than leaking links', () => {
  assert.deepEqual(visibleSections(undefined), []);
  assert.deepEqual(visibleSections(null), []);
  assert.deepEqual(visibleSections('nope'), []);
});

test('every link declares at least one permission — no unreachable entries', () => {
  for (const section of NAV_SECTIONS) {
    assert.ok(section.links.length > 0, `${section.label} has no links`);
    for (const link of section.links) {
      assert.ok(Array.isArray(link.perms) && link.perms.length > 0, `${link.label} declares no perms`);
      assert.ok(link.to && link.label && link.icon, `${link.label} is missing to/label/icon`);
    }
  }
});

test('sections have unique ids, and every page belongs to exactly one', () => {
  const ids = NAV_SECTIONS.map((section) => section.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(NAV_SECTIONS.every((section) => section.id && section.icon));
  const paths = NAV_SECTIONS.flatMap((section) => section.links.map((link) => link.to));
  assert.equal(new Set(paths).size, paths.length);
});

test('the open section follows the page; pinned pages belong to none', () => {
  assert.equal(sectionIdForPath('/admin/vlans'), 'network');
  assert.equal(sectionIdForPath('/admin/hosts/7'), 'compute');
  assert.equal(sectionIdForPath('/admin/users'), 'access');
  assert.equal(sectionIdForPath('/dashboard'), null);
  assert.equal(sectionIdForPath('/websites'), null);
  assert.equal(sectionIdForPath('/admin/usersx'), null);
});

test('visibleSections does not mutate the shared model', () => {
  const before = JSON.stringify(NAV_SECTIONS);
  visibleSections(canFrom(user({ canManageUsers: true })));
  visibleSections(canFrom(user({}, true)));
  assert.equal(JSON.stringify(NAV_SECTIONS), before);
});

test('route guards use the same permission source as navigation', () => {
  assert.deepEqual(adminRoutePermissions('/admin/operations'), ['canManageHosts']);
  assert.deepEqual(adminRoutePermissions('/admin/users'), ['canManageUsers']);
});

// --- exhaustive invariants over every permission combination ----------------

// All 2^n grant maps a non-admin can hold.
function everyGrantCombination() {
  const combos = [];
  for (let mask = 0; mask < (1 << ALL_PERMS.length); mask++) {
    const perms = {};
    ALL_PERMS.forEach((perm, i) => { if (mask & (1 << i)) perms[perm] = true; });
    combos.push(perms);
  }
  return combos;
}

test('a section appears exactly when at least one of its links is visible', () => {
  for (const perms of [...everyGrantCombination().map((p) => user(p)), user({}, true)]) {
    const can = makeCan(perms);
    const sections = visibleSections(can);
    for (const model of NAV_SECTIONS) {
      const expected = model.links.filter((l) => l.perms.some(can));
      const rendered = sections.find((s) => s.label === model.label);
      if (expected.length === 0) {
        assert.equal(rendered, undefined, `${model.label} rendered with no visible links`);
      } else {
        assert.ok(rendered, `${model.label} hidden despite ${expected.length} visible link(s)`);
        assert.deepEqual(rendered.links.map((l) => l.to), expected.map((l) => l.to));
      }
    }
    // No empty shells, and section order is always the model's order.
    assert.ok(sections.every((s) => s.links.length > 0));
    assert.deepEqual(
      sections.map((s) => s.label),
      NAV_SECTIONS.map((s) => s.label).filter((label) => sections.some((s) => s.label === label)),
    );
  }
});

// The original hand-gated sidebar, as the links it granted (its sections have
// since been regrouped), so the model can be diffed against it instead of trusted.
function legacyLinks({ isAdmin = false, permissions = {} }) {
  const can = (perm) => !!(isAdmin || permissions[perm]);
  return [
    can('canManageHosts') && 'Proxmox hosts',
    can('canManageFirewalls') && 'Firewalls',
    can('canManageFirewalls') && 'Workflows',
    can('canManageTemplates') && 'Templates',
    isAdmin && 'Leases',
    can('canManageVlans') && 'Networks',
    can('canManagePolicies') && 'Network rules',
    // The section gate used to hide this link from users holding nothing else.
    (can('canManageFirewalls') || can('canManagePortForwards')) && 'Port forwards',
    can('canManageWebsites') && 'All websites',
    can('canManageAssignments') && 'Assignments',
    can('canManageUsers') && 'Members',
    can('canManageUsers') && 'Roles',
    isAdmin && 'Notifications',
    can('canViewAuditLog') && 'Audit log',
  ].filter(Boolean);
}

test('regrouping changed where links live, never who sees them', () => {
  const added = new Set(['Operations', 'Energy data', 'Support payments']);
  for (const u of [...everyGrantCombination().map((p) => user(p)), user({}, true)]) {
    const labels = visibleSections(makeCan(u)).flatMap((section) => section.links.map((link) => link.label));
    assert.deepEqual(labels.filter((label) => !added.has(label)).sort(), legacyLinks(u).sort(), `changed for ${JSON.stringify(u)}`);
  }
});
