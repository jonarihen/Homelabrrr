import { Link } from 'react-router-dom';
import api from '../../api.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import useRequestSummary, { refreshRequests } from '../../hooks/useRequestSummary.js';
import { when } from '../../utils/requests.js';
import { Button, Panel, Row, Rows, Section } from '../sections.jsx';
import AskForVm from './AskForVm.jsx';

const SHOWN = 3;

// On the overview: what is new for this person, and who waits for their answer.
export default function OverviewNews({ noVms }) {
  const { user } = useAuth();
  const { waiting, news } = useRequestSummary();
  const seen = async () => {
    await api.post('/requests/news/seen', { ids: news.map((item) => item.id) }).catch(() => {}); // shown again next time
    refreshRequests();
  };
  const askForVm = noVms && user && !user.isAdmin && !user.canProvision && !user.canCreateVms;
  if (!news.length && !waiting.length && !askForVm) return null;

  return (
    <div className="mb-6 space-y-6">
      {news.length > 0 && (
        <Section title="News for you" actions={<Button onClick={seen}>Got it</Button>}>
          <Rows>
            {news.map((item) => (
              <Row key={item.id} title={item.title} about={<span className="whitespace-pre-line wrap-anywhere">{item.body}</span>}>
                <span className="text-xs text-gray-400">{when(item.createdAt)}</span>
                {item.path && <Link to={item.path} className="text-xs text-orange-400 hover:underline">Open</Link>}
              </Row>
            ))}
          </Rows>
        </Section>
      )}

      {waiting.length > 0 && (
        <Section
          title={waiting.length === 1 ? '1 request waits for your answer' : `${waiting.length} requests wait for your answer`}
          actions={<Link to="/requests" className="border border-gray-700 px-3 py-1.5 text-xs text-gray-200 hover:border-orange-600">Open requests</Link>}
        >
          <Rows>
            {waiting.slice(0, SHOWN).map((row) => <Row key={row.id} title={<span className="wrap-anywhere">{row.title}</span>} about={row.username} />)}
            {waiting.length > SHOWN && <Row about={`and ${waiting.length - SHOWN} more`} />}
          </Rows>
        </Section>
      )}

      {askForVm && (
        <Section title="You have no VM yet">
          <Panel>
            <p className="text-sm text-gray-300">An administrator can assign you a VM, or let you create your own. They get your request at once, and you find the answer here.</p>
            <AskForVm className="mt-3" />
          </Panel>
        </Section>
      )}
    </div>
  );
}
