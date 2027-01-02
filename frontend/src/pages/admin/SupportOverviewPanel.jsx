import { Section } from '../../components/sections.jsx';
import SupportCoverage from '../../components/SupportCoverage.jsx';

// The owner's copy of the cost coverage members also see on the Support and
// Energy pages, with the month-by-month table and the owner-only hints.
export default function SupportOverviewPanel({ refreshKey, uncounted = 0 }) {
  return <Section title="What the lab costs and who pays it" about="Electricity against what members gave, over the last 24 months. Members see the same totals; nobody is named.">
    <SupportCoverage audience="owner" table refreshKey={refreshKey} uncounted={uncounted} />
  </Section>;
}
