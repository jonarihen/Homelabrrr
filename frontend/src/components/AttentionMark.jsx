import { shortProblem } from '../utils/attention.js';
import { Tag } from './Status.jsx';

/** What needs attention on a VM in a few words, for the list of VMs. */
export default function AttentionMark({ problems }) {
  return (problems || []).map((problem) => {
    const text = shortProblem(problem);
    return text && <Tag key={problem.kind} tone={problem.urgent ? 'danger' : 'warning'}>{text}</Tag>;
  });
}
