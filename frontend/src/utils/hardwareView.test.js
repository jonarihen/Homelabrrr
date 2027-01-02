import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionNotices, connectionStatusText, formatAge, powerPoints, sensorTroubles, telemetryState, testFailureText, tlsTrustText, writePrivilegeText } from './hardwareView.js';

test('every backend connection state has operator text', () => {
  for (const status of ['not_tested', 'online', 'unreachable', 'authentication_failed', 'insufficient_privilege', 'tls_failed', 'unsupported', 'unsupported_identity', 'identity_changed', 'invalid_target']) {
    assert.notEqual(connectionStatusText(status), 'Unknown state', status);
  }
  assert.equal(connectionStatusText('something_new'), 'Unknown state');
});

test('TLS-off and certificate problems are explained, never silently accepted', () => {
  const off = connectionNotices({ verify_tls: false, last_status: 'online' });
  assert.equal(off.length, 1);
  assert.equal(off[0].tone, 'warn');
  assert.match(off[0].text, /TLS verification is OFF/);
  const certNoCa = connectionNotices({ verify_tls: true, last_status: 'tls_failed', has_ca_certificate: false });
  assert.match(certNoCa[0].text, /Add the issuing private CA/);
  const certWithCa = connectionNotices({ verify_tls: true, last_status: 'tls_failed', has_ca_certificate: true });
  assert.match(certWithCa[0].text, /did not verify against the configured CA/);
  assert.match(connectionNotices({ verify_tls: true, last_status: 'insufficient_privilege' })[0].text, /lacks read privilege/);
  assert.match(connectionNotices({ verify_tls: true, last_status: 'authentication_failed', collection_enabled: false })[0].text, /Update the password/);
  assert.deepEqual(connectionNotices({ verify_tls: true, last_status: 'online' }), []);
  assert.deepEqual(connectionNotices(null), []);
  assert.match(connectionNotices({ verify_tls: true, last_status: 'unreachable' })[0].text, /could not be reached.*backend container/);
  assert.match(connectionNotices({ verify_tls: false, last_status: 'tls_failed' }).at(-1).text, /handshake.*even without certificate verification/);
});

test('write privilege is reported as unverified, never as granted', () => {
  assert.match(writePrivilegeText({ writePrivilege: 'unverified' }), /^Unverified/);
  assert.equal(writePrivilegeText(null), 'Not tested');
});

test('telemetry panel states distinguish unsupported, disabled, waiting, offline, stale and online', () => {
  const connection = { capabilities: { monitoring: 'supported' } };
  assert.equal(telemetryState(connection, null).state, 'loading');
  assert.equal(telemetryState({ capabilities: { monitoring: 'unsupported' } }, { collectionEnabled: true }).state, 'unsupported');
  assert.equal(telemetryState(connection, { collectionEnabled: false, latest: null }).state, 'disabled');
  assert.equal(telemetryState(connection, { collectionEnabled: true, latest: null, lastErrorCode: null }).state, 'no_data');
  assert.equal(telemetryState(connection, { collectionEnabled: true, latest: null, lastErrorCode: 'timeout' }).state, 'offline');
  assert.equal(telemetryState(connection, { collectionEnabled: true, latest: { stale: true, ageSeconds: 900 }, lastErrorCode: 'unreachable' }).state, 'offline');
  assert.equal(telemetryState(connection, { collectionEnabled: true, latest: { stale: true, ageSeconds: 900 }, lastErrorCode: null }).state, 'stale');
  assert.equal(telemetryState(connection, { collectionEnabled: true, latest: { stale: false, ageSeconds: 20 }, lastErrorCode: 'timeout' }).state, 'degraded');
  assert.equal(telemetryState(connection, { collectionEnabled: true, latest: { stale: false, ageSeconds: 20 }, lastErrorCode: null }).state, 'online');
  assert.equal(formatAge(45), '45s');
  assert.equal(formatAge(900), '15 min');
  assert.equal(formatAge(null), 'unknown');
});

const range = { start: '2026-10-08T00:00:00.000Z', end: '2026-10-08T01:00:00.000Z', binSeconds: 60 };
const point = (minute, mean, min = mean, max = mean) => ({ at: new Date(Date.parse(range.start) + minute * 60_000).toISOString(), mean_watts: String(mean), min_watts: String(min), max_watts: String(max) });

test('a reading that is missing stays missing and is never plotted as zero', () => {
  const points = powerPoints({ range, points: [point(0, 100, 90, 120), { at: point(1, 0).at, mean_watts: null, min_watts: null, max_watts: null }, point(2, 110)] });
  assert.deepEqual(points.map(({ watts, low, high }) => [watts, low, high]), [[100, 90, 120], [110, 110, 110]]);
  assert.deepEqual(powerPoints(null), []);
});

test('a sensor that calls itself unwell is named', () => {
  assert.deepEqual(sensorTroubles({ temperatures: [{ name: 'Inlet', celsius: 21 }], fans: [{ name: 'Fan 2', health: 'Critical' }], powerSupplies: [{ name: 'PSU 1', health: 'OK' }], powerRedundancy: { health: 'Warning' } }),
    ['Fan 2: Critical', 'Power redundancy: Warning']);
  assert.deepEqual(sensorTroubles(undefined), []);
});

test('a failed test names the category and the backend diagnosis', () => {
  assert.equal(testFailureText({ status: 'unreachable', detail: 'connection refused — nothing is listening on that port (ECONNREFUSED)' }),
    'Connection test failed: Unreachable, connection refused — nothing is listening on that port (ECONNREFUSED)');
  assert.equal(testFailureText({ status: 'tls_failed' }), 'Connection test failed: TLS verification failed');
  assert.equal(testFailureText({ error: 'Connection not found' }), 'Connection not found');
  assert.equal(testFailureText(undefined), 'Connection test failed');
});

test('a pinned certificate is its own trust state', () => {
  const pin = 'AB:'.repeat(31) + 'CD';
  assert.equal(tlsTrustText({ verify_tls: false, tls_fingerprint: pin }), 'Pinned (SHA-256 AB:AB:AB:AB…)');
  assert.equal(tlsTrustText({ verify_tls: true, has_ca_certificate: true }), 'Verified (private CA)');
  assert.equal(tlsTrustText({ verify_tls: false }), 'NOT verified');
  assert.deepEqual(connectionNotices({ verify_tls: false, tls_fingerprint: pin, last_status: 'online' }), [], 'pinning is not the break-glass warning');
  assert.match(connectionNotices({ verify_tls: false, tls_fingerprint: pin, last_status: 'tls_failed' })[0].text, /different certificate than the pinned one/);
});
