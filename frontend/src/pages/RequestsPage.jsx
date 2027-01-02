import { useCallback, useEffect, useState } from 'react';
import api from '../api.js';
import { Empty, Loading } from '../components/Callout.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import Layout from '../components/Layout.jsx';
import Page from '../components/Page.jsx';
import AnswerModal from '../components/requests/AnswerModal.jsx';
import RequestModal from '../components/requests/RequestModal.jsx';
import { Button, Row, Rows, Section } from '../components/sections.jsx';
import Status from '../components/Status.jsx';
import When from '../components/When.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useToast } from '../contexts/FeedbackContext.jsx';
import { refreshRequests } from '../hooks/useRequestSummary.js';
import { STATES } from '../utils/requests.js';

// Words of a member or an administrator: kept as typed, and never wider than the page.
const Words = ({ children }) => <p className="whitespace-pre-line text-gray-100 wrap-anywhere">{children}</p>;

export default function RequestsPage() {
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
      <Page
        title="Requests"
        about={user?.isAdmin ? 'What members ask for. Approving makes the change at once.' : 'Ask for higher limits, a port forward, access, a permission or anything else you need an administrator for.'}
        actions={!user?.isAdmin && <Button kind="primary" onClick={() => setAsking(true)}>New request</Button>}
      >
        <ErrorCallout error={error} fallback="The requests could not be loaded. Reload the page to try again." />
        {!data && !error && <Loading label="Loading the requests…" />}

        {data && (user?.isAdmin || toDecide.length > 0) && (
          <Section title="Waiting for your answer">
            {toDecide.length === 0 ? <Empty title="Nobody is waiting for an answer." /> : (
              <Rows>
                {toDecide.map((row) => (
                  <Row key={row.id} title={row.title} about={<div className="space-y-1">
                    <p>{row.username}, <When at={row.createdAt} /></p>
                    <Words>{row.reason}</Words>
                    {row.problem && <p className="text-yellow-400 wrap-anywhere">Could not be approved: {row.problem}</p>}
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
            {mine.length === 0 ? <Empty title="You have not asked for anything yet">The answer to a request shows up here and on the overview.</Empty> : (
              <Rows>
                {mine.map((row) => (
                  <Row key={row.id} title={row.title} about={<div className="space-y-1">
                    <p>Asked <When at={row.createdAt} />{row.decidedAt && row.state !== 'withdrawn' && <>, answered <When at={row.decidedAt} />{row.decidedBy && ` by ${row.decidedBy}`}</>}</p>
                    {row.granted && <p>{row.granted}</p>}
                    {row.answer && <Words>{row.answer}</Words>}
                  </div>}>
                    <Status tone={(STATES[row.state] || STATES.open).tone}>{(STATES[row.state] || STATES.open).label}</Status>
                    {row.state === 'open' && <Button onClick={() => withdraw(row)} aria-label={`Withdraw: ${row.title}`}>Withdraw</Button>}
                  </Row>
                ))}
              </Rows>
            )}
          </Section>
        )}
      </Page>
      {asking && <RequestModal onClose={() => setAsking(false)} onSent={load} />}
      {answering && <AnswerModal request={answering} onClose={() => setAnswering(null)} onAnswered={load} />}
    </Layout>
  );
}
