import api from '../../api.js';
import useRequestSummary, { refreshRequests } from '../../hooks/useRequestSummary.js';
import { Button, Row, Rows, Section } from '../sections.jsx';
import When from '../When.jsx';

const SHOWN = 3;

// On the overview: what is new for this person, and who waits for their answer.
export default function OverviewNews() {
  const { waiting, news } = useRequestSummary();
  const seen = async () => {
    await api.post('/requests/news/seen', { ids: news.map((item) => item.id) }).catch(() => {}); // shown again next time
    refreshRequests();
  };

  return (
    <>
      {news.length > 0 && (
        <Section title="News for you" actions={<Button onClick={seen}>Got it</Button>}>
          <Rows>
            {news.map((item) => (
              <Row key={item.id} title={item.title} about={<><p className="whitespace-pre-line wrap-anywhere">{item.body}</p><p className="mt-0.5"><When at={item.createdAt} /></p></>}>
                {item.path && <Button to={item.path} aria-label={`Open: ${item.title}`}>Open</Button>}
              </Row>
            ))}
          </Rows>
        </Section>
      )}

      {waiting.length > 0 && (
        <Section
          title={waiting.length === 1 ? '1 request waits for your answer' : `${waiting.length} requests wait for your answer`}
          actions={<Button to="/requests">Open requests</Button>}
        >
          <Rows>
            {waiting.slice(0, SHOWN).map((row) => <Row key={row.id} title={<span className="wrap-anywhere">{row.title}</span>} about={row.username} />)}
            {waiting.length > SHOWN && <Row about={`and ${waiting.length - SHOWN} more`} />}
          </Rows>
        </Section>
      )}
    </>
  );
}
