import { useEffect, useState } from 'react';
import api from '../../api.js';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import { Button, Row, Rows, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';

// What is missing comes first, then what wants a look.
const STATES = { missing: ['danger', 'Missing', 0], warn: ['warning', 'Check', 1], ok: ['ok', 'OK', 2] };
const state = (check) => STATES[check.status] || STATES.ok;

// For administrators only: it names environment variables and what the features wait for.
export default function Setup() {
  const [readiness, setReadiness] = useState(null);
  const [error, setError] = useState(null);
  const [all, setAll] = useState(false);
  useEffect(() => { api.get('/admin/readiness').then((r) => setReadiness(r.data)).catch(setError); }, []);

  if (error) return <Section title="Setup"><ErrorCallout error={error} fallback="The state of the setup could not be loaded." /></Section>;
  const checks = [...(readiness?.checks || [])].sort((a, b) => state(a)[2] - state(b)[2]);
  if (!checks.length) return null;
  const open = checks.filter((check) => check.status !== 'ok');
  const shown = all ? checks : open;
  return (
    <Section
      title="Setup"
      about={open.length ? `${checks.length - open.length} of ${checks.length} checks are fine` : `All ${checks.length} checks are fine`}
      actions={open.length < checks.length && <Button aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${checks.length}`}</Button>}
    >
      {shown.length > 0 && (
        <Rows>
          {shown.map((check) => (
            <Row key={check.id} title={check.label} about={check.detail}>
              <Status tone={state(check)[0]}>{state(check)[1]}</Status>
              {check.href && <Button to={check.href} aria-label={`Fix: ${check.label}`}>Fix</Button>}
            </Row>
          ))}
        </Rows>
      )}
    </Section>
  );
}
