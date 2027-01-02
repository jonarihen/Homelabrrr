import { useEffect, useState } from 'react';
import api from '../../api.js';
import Callout, { Loading } from '../Callout.jsx';
import { Row, Rows, Section } from '../sections.jsx';
import Status from '../Status.jsx';

// A wrong TRUST_PROXY makes the portal see the reverse proxy's address instead
// of the user's, which silently breaks per-IP login lockout and the audit log's
// IP column. Comparing this line against your real public IP diagnoses it.
export default function ConnectionSection() {
  const [info, setInfo] = useState(undefined); // null when it could not be loaded
  useEffect(() => { api.get('/health/client-ip').then(({ data }) => setInfo(data)).catch(() => setInfo(null)); }, []);

  const mismatch = !!info && (info.suspicious || info.agrees === false);
  const state = mismatch ? ['warning', 'Does not match'] : info?.agrees === true ? ['ok', 'Matches'] : ['off', 'Not checked'];
  return (
    <Section title="Your connection" about="The address the portal locks out after wrong passwords, and writes into the audit log.">
      {info === undefined && <Loading rows={1} />}
      {info === null && <Rows><Row about="It cannot be shown right now." /></Rows>}
      {info && (
        <Rows>
          <Row title={<span className="select-all font-mono">{info.ip || 'unknown'}</span>} about={<>{info.hops === 1 ? '1 proxy' : `${info.hops} proxies`} on the way, <span className="font-mono">TRUST_PROXY={info.trustProxy}</span></>}>
            <Status tone={state[0]}>{state[1]}</Status>
          </Row>
        </Rows>
      )}
      {mismatch ? (
        <Callout tone="warning" title="The portal counts its proxies wrong">
          <p>{info.reason}</p>
          <p className="mt-1">An administrator has to set <code className="font-mono">TRUST_PROXY</code> to the number of proxies in front of the backend, see “Counting your proxies” in the README.</p>
        </Callout>
      ) : info && <p className="text-xs text-gray-400">If this is not your public address, the portal sees a proxy instead of you. Tell an administrator to check <code className="font-mono">TRUST_PROXY</code>.</p>}
    </Section>
  );
}
