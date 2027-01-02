import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldPromptReauth } from './reauthPrompt.js';

const refused = (url, more) => ({ config: { url, ...more }, response: { data: { code: 'REAUTHENTICATION_REQUIRED' } } });

test('pages without a dialog of their own are asked for, the others and a second refusal are not', () => {
  for (const url of ['/admin/users/3', '/admin/invites', 'auth/change-username', '/requests/1/approve', '/ssh/keys/1/private-key']) assert.equal(shouldPromptReauth(refused(url)), true, url);
  for (const url of ['/admin/operations/backups', '/ssh/keys/1', '/admin/userspace', '/requestsomething']) assert.equal(shouldPromptReauth(refused(url)), false, url);
  assert.equal(shouldPromptReauth(refused('/requests/1/approve', { _reauthRetried: true })), false);
  assert.equal(shouldPromptReauth({ config: { url: '/admin/users' }, response: { data: { error: 'No' } } }), false);
});
