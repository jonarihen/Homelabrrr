// Pure presentation helpers for the PVE Hosts → node → Hardware section.
// Kept free of React so the states/labels/chart geometry are unit-tested.

const STATUS_TEXT = {
  not_tested: 'Not tested',
  online: 'Online',
  unreachable: 'Unreachable',
  authentication_failed: 'Authentication failed',
  insufficient_privilege: 'Insufficient privilege',
  tls_failed: 'TLS verification failed',
  unsupported: 'Unsupported capability',
  unsupported_identity: 'No stable system identity',
  identity_changed: 'Physical identity changed',
  invalid_target: 'Invalid management target',
};

export function connectionStatusText(status) {
  return STATUS_TEXT[status] || 'Unknown state';
}

export function connectionStatusTone(status) {
  if (status === 'online') return 'ok';
  if (status === 'not_tested') return 'info';
  return 'error';
}

// Operator-facing explanations. Never includes vendor payloads or secrets:
// everything here is derived from the safe connection DTO.
export function connectionNotices(connection) {
  if (!connection) return [];
  const notices = [];
  if (connection.verify_tls === false && !connection.tls_fingerprint) {
    notices.push({ tone: 'warn', text: 'TLS verification is OFF for this iLO: its password goes to whoever answers at this address. Pin the certificate or add the private CA.' });
  }
  switch (connection.last_status) {
    case 'tls_failed':
      notices.push({ tone: 'error', text: connection.tls_fingerprint
        ? 'The iLO presented a different certificate than the pinned one, so nothing was sent to it. If you replaced the certificate of the iLO, fetch and confirm the new one where you edit the host. If you did not, somebody may be posing as it.'
        : connection.verify_tls === false
        ? 'The TLS handshake with the iLO failed even without certificate verification. Older iLO 4 firmware offers only legacy TLS settings that the backend refuses; update the iLO firmware.'
        : connection.has_ca_certificate
        ? 'The iLO certificate did not verify against the configured CA. Check that the CA is the issuer and that the management host matches the certificate name.'
        : 'The iLO certificate could not be verified. Add the issuing private CA (PEM) or use the hostname on the certificate; disabling verification is not a fix.' });
      break;
    case 'authentication_failed':
      notices.push({ tone: 'error', text: connection.collection_enabled
        ? 'iLO rejected the credentials. Collection backs off and will disable itself after repeated rejections to avoid an iLO account lockout.'
        : 'iLO rejected the credentials. Update the password and test again before re-enabling collection.' });
      break;
    case 'insufficient_privilege':
      notices.push({ tone: 'error', text: 'The account authenticated but lacks read privilege for a required Redfish resource. A read-only account with Login privilege is enough for monitoring.' });
      break;
    case 'unsupported':
      notices.push({ tone: 'error', text: 'A required Redfish resource was missing or not understood by this firmware.' });
      break;
    case 'unsupported_identity':
      notices.push({ tone: 'error', text: 'iLO reported neither a system UUID nor a serial number, so telemetry cannot be bound to a physical server.' });
      break;
    case 'identity_changed':
      notices.push({ tone: 'error', text: 'This address now answers as a different physical server. Decommission this connection and create a new one for the replacement.' });
      break;
    case 'unreachable':
      notices.push({ tone: 'error', text: 'The iLO could not be reached. Check the management address and HTTPS port, and that the backend container can route to the iLO network.' });
      break;
    case 'invalid_target':
      notices.push({ tone: 'error', text: 'The management target resolves to a prohibited address or redirected the request.' });
      break;
    case 'not_tested':
      notices.push({ tone: 'info', text: 'Not tested since the last change. Collection and control stay off until a successful read-only test.' });
      break;
    default:
  }
  return notices;
}

// One line for a failed read-only test: the category plus the backend's safe
// diagnosis (socket/TLS error code, HTTP status or Redfish path).
export function testFailureText(body) {
  if (!body?.status) return body?.error || 'Connection test failed';
  return `Connection test failed: ${connectionStatusText(body.status)}${body.detail ? `, ${body.detail}` : ''}`;
}

export function tlsTrustText(connection) {
  if (connection?.tls_fingerprint) return `Pinned (SHA-256 ${connection.tls_fingerprint.slice(0, 11)}…)`;
  if (connection?.verify_tls) return connection.has_ca_certificate ? 'Verified (private CA)' : 'Verified';
  return 'NOT verified';
}

export function writePrivilegeText(capabilities) {
  // Discovery never writes to find out, so it can only ever report unverified.
  return capabilities?.writePrivilege === 'unverified' ? 'Unverified until the mode is changed once' : 'Not tested';
}

// Anything a sensor itself calls wrong, in words, so that it is seen without opening the list.
export function sensorTroubles(health) {
  const all = [...(health?.temperatures || []), ...(health?.fans || []), ...(health?.powerSupplies || []), { name: 'Power redundancy', health: health?.powerRedundancy?.health }];
  return all.filter((item) => item.health && item.health !== 'OK').map((item) => `${item.name}: ${item.health}`);
}

// One state for the telemetry panel. Order matters: an unsupported metric
// or disabled collection is not "offline", and missing data is never zero.
export function telemetryState(connection, telemetry) {
  if (!telemetry) return { state: 'loading', text: 'Loading the readings…' };
  if (connection?.capabilities?.monitoring === 'unsupported') return { state: 'unsupported', text: 'This iLO does not report watts' };
  const { latest } = telemetry;
  const failed = telemetry.lastErrorCode ? telemetry.lastErrorCode.replaceAll('_', ' ') : '';
  if (!telemetry.collectionEnabled) return { state: 'disabled', text: latest ? 'Not collecting, this is the last reading' : 'Not collecting' };
  if (!latest) return failed ? { state: 'offline', text: `No reading yet, the last try failed (${failed})` } : { state: 'no_data', text: 'Waiting for the first reading' };
  if (latest.stale) {
    const age = formatAge(latest.ageSeconds);
    return failed ? { state: 'offline', text: `Offline, last reading ${age} ago (${failed})` } : { state: 'stale', text: `Stale, last reading ${age} ago` };
  }
  return failed ? { state: 'degraded', text: `The last try failed (${failed})` } : { state: 'online', text: 'Collecting' };
}

export function formatAge(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return 'unknown';
  const s = Math.max(0, Math.round(Number(seconds)));
  if (s < 120) return `${s}s`;
  if (s < 7200) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}

export function formatWatts(value) {
  return value == null || !Number.isFinite(Number(value)) ? '—' : `${Number(value).toFixed(0)} W`;
}

/** The readings of the last day as the shared chart wants them. Number(null) is 0, so what is missing stays missing. */
export function powerPoints(telemetry) {
  const number = (value) => (value == null || value === '' ? NaN : Number(value));
  return (telemetry?.points || []).map((point) => ({ at: point.at, watts: number(point.mean_watts), low: number(point.min_watts), high: number(point.max_watts) }))
    .filter((point) => Number.isFinite(point.watts));
}
