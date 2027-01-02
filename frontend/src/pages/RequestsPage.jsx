import { useCallback, useEffect, useState } from 'react';
import api from '../api.js';
import ErrorCallout from '../components/ErrorCallout.jsx';
import Layout from '../components/Layout.jsx';
import AnswerModal from '../components/requests/AnswerModal.jsx';
import RequestModal from '../components/requests/RequestModal.jsx';
import { Button, Panel, Row, Rows, Section } from '../components/sections.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useToast } from '../contexts/FeedbackContext.jsx';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import { refreshRequests } from '../hooks/useRequestSummary.js';
import { STATES, when } from '../utils/requests.js';

function State({ state }) {
  const { label, led } = STATES[state] || STATES.open;
  return <span className="inline-flex items-center gap-2 text-xs text-gray-200"><span aria-hidden="true" className={`aaris-led ${led}`} />{label}</span>;
}

// Words of a member or an administrator: kept as typed, and never wider than the page.
const Words = ({ children }) => <p className="whitespace-pre-line wrap-anywhere">{children}</p>;

export default function RequestsPage() {
  useDocumentTitle('Requests');
  const { user } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [asking, setAsking] = useState(false);
  const [answering, setAnswering] = useState(null);

  const load = useCallback(() => api.get('/requests')
    .then((r) => { setData({ mine: r.data?.mine || [], toDecide: r.data?.toDecide || [] }); setError(null); })
    .catch(setError), []);
  useEffect(() => { load(); }, [load]);

  const withdraw = async (row) => {
    try {
      await api.post(`/requests/${row.id}/withdraw`);
      toast.success('Request withdrawn.');
      refreshRequests();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not withdraw the request. Try again.');
    }
    load();
  };

  const { mine, toDecide } = data || { mine: [], toDecide: [] };
  return (
    <Layout>
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 lg:px-8">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-gray-100">Requests</h1>
            <p className="mt-1 max-w-2xl text-xs text-gray-400">
              {user?.isAdmin ? 'What members ask for. Approving makes the change at once.' : 'Ask for higher limits, a port forward, access, a permission or anything else you need an administrator for.'}
            </p>
          </div>
          {!user?.isAdmin && <Button kind="primary" onClick={() => setAsking(true)}>New request</Button>}
        </header>

        <ErrorCallout error={error} fallback="Could not load the requests. Reload the page to try again." />
        {!data && !error && <div className="h-24 animate-pulse bg-gray-900" />}

        {data && (user?.isAdmin || toDecide.length > 0) && (
          <Section title="Waiting for your answer">
            {toDecide.length === 0 ? <Panel><p className="text-sm text-gray-400">Nobody is waiting for an answer.</p></Panel> : (
              <Rows>
                {toDecide.map((row) => (
                  <Row key={row.id} title={<span className="wrap-anywhere">{row.title}</span>} about={<div className="space-y-1">
                    <p>{row.username}, {when(row.createdAt)}</p>
                    <Words>{row.reason}</Words>
                    {row.problem && <p className="text-amber-400 wrap-anywhere">Could not be approved: {row.problem}</p>}
                  </div>}>
                    <Button onClick={() => setAnswering(row)} aria-label={`Answer ${row.username}: ${row.title}`}>Answer</Button>
                  </Row>
                ))}
              </Rows>
            )}
          </Section>
        )}

        {data && (!user?.isAdmin || mine.length > 0) && (
          <Section title="Your requests">
            {mine.length === 0 ? <Panel><p className="text-sm text-gray-400">You have not asked for anything yet. The answer to a request shows up here and on the overview.</p></Panel> : (
              <Rows>
                {mine.map((row) => (
                  <Row key={row.id} title={<span className="wrap-anywhere">{row.title}</span>} about={<div className="space-y-1">
                    <p>Asked {when(row.createdAt)}{row.decidedAt && row.state !== 'withdrawn' ? `, answered ${when(row.decidedAt)}${row.decidedBy ? ` by ${row.decidedBy}` : ''}` : ''}</p>
                    {row.granted && <p className="text-gray-200">{row.granted}</p>}
                    {row.answer && <Words><span className="text-gray-200">{row.answer}</span></Words>}
                  </div>}>
                    <State state={row.state} />
                    {row.state === 'open' && <Button onClick={() => withdraw(row)} aria-label={`Withdraw: ${row.title}`}>Withdraw</Button>}
                  </Row>
                ))}
              </Rows>
            )}
          </Section>
        )}
      </div>
      {asking && <RequestModal onClose={() => setAsking(false)} onSent={load} />}
      {answering && <AnswerModal request={answering} onClose={() => setAnswering(null)} onAnswered={load} />}
    </Layout>
  );
}
