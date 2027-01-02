import { useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api.js';
import Callout, { Empty } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Input, Select, Textarea } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { Button, Section } from '../../components/sections.jsx';
import { Tag } from '../../components/Status.jsx';
import { Segmented } from '../../components/Tabs.jsx';
import When from '../../components/When.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { encodeNodeRef, routeNode, sameNode } from '../../utils/nodeRef.js';

// `mail`: who gets a new notice by mail (backend: utils/mailTopics.ts).
const LEVELS = {
  info: { label: 'Information', tone: 'info', mail: 'other announcements' },
  maintenance: { label: 'Maintenance', tone: 'warning', mail: 'maintenance mail' },
  warning: { label: 'Warning', tone: 'danger', mail: 'critical alerts' },
};

export default function Notices({ notices, vms, maintenance, isAdmin, onChanged }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [editing, setEditing] = useState(null); // the notice, without an id when it is new

  const change = async (request) => {
    try { await request; onChanged(); } catch (e) { toast.error(e.response?.data?.error || 'The notice could not be changed. Try again.'); }
  };
  const remove = async (notice) => {
    if (!await confirm({ title: 'Delete notice', message: `Delete the notice “${notice.title}”?`, confirmLabel: 'Delete', danger: true })) return;
    change(api.delete(`/portal/notices/${notice.id}`));
  };

  return (
    <Section title="Notices" about="What is planned, new or broken" actions={isAdmin && <Button onClick={() => setEditing({ title: '', body: '', level: 'info' })}>New notice</Button>}>
      {notices.length === 0 && <Empty title="No notices">Nothing planned, nothing broken.</Empty>}
      {notices.map((notice) => (
        <Notice key={notice.id} notice={notice}>
          <OwnVmsOnNode vms={vms} maintenance={maintenance?.find((m) => m.noticeId === notice.id)} />
          {isAdmin && (notice.source === 'node_maintenance' ? <p className="mt-2 text-xs">Made by the portal. It closes when the node leaves maintenance.</p> : (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="small" onClick={() => setEditing({ id: notice.id, title: notice.title, body: notice.body ?? '', level: notice.level })}>Edit</Button>
              <Button size="small" onClick={() => change(api.put(`/portal/notices/${notice.id}`, { active: !notice.active }))}>{notice.active ? 'Hide' : 'Show again'}</Button>
              <Button size="small" kind="danger" onClick={() => remove(notice)}>Delete</Button>
            </div>
          ))}
        </Notice>
      ))}
      {editing && <NoticeEditor initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />}
    </Section>
  );
}

function Notice({ notice, children }) {
  const level = LEVELS[notice.level] || LEVELS.info;
  return (
    <Callout tone={level.tone} title={<span className="text-sm wrap-anywhere">{notice.title}</span>}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {level !== LEVELS.info && <Tag tone={level.tone}>{level.label}</Tag>}
        {notice.active === false && <Tag>Hidden</Tag>}
        {notice.created_at && <When at={notice.created_at} />}
      </p>
      {/* Only the server's restricted Markdown renderer supplies bodyHtml. Keep the editable source as text. */}
      {notice.bodyHtml ? (
        <div className="notice-body mt-2 wrap-anywhere" dangerouslySetInnerHTML={{ __html: notice.bodyHtml }} />
      ) : notice.body && <p className="mt-2 whitespace-pre-wrap wrap-anywhere">{notice.body}</p>}
      {children}
    </Callout>
  );
}

// A notice about a node says which of the reader's own VMs it concerns. People who
// see every VM get a list without owners, so there it stays out.
function OwnVmsOnNode({ vms, maintenance }) {
  if (!maintenance) return null;
  const node = encodeNodeRef(maintenance.hostId, maintenance.node);
  const own = vms.filter((vm) => vm.assignmentId && sameNode(routeNode(vm), node));
  if (!own.length) return null;
  const shown = own.slice(0, own.length > 4 ? 3 : 4);
  const last = own.length - 1;
  return (
    <p className="mt-2 text-yellow-400">
      {own.length === 1 ? 'Your VM ' : 'Your VMs '}
      {shown.map((vm, i) => (
        <span key={`${vm.node}-${vm.vmid}`}>
          {i > 0 && (i === last ? ' and ' : ', ')}
          <Link to={`/vm/${routeNode(vm)}/${vm.vmid}`} className="text-orange-400 underline underline-offset-2">{vm.name || `VM ${vm.vmid}`}</Link>
        </span>
      ))}
      {own.length > shown.length && ` and ${own.length - shown.length} more`}
      {own.length === 1 ? ' is on this node.' : ' are on this node.'}
    </p>
  );
}

// Write, look at it as people will see it, then publish.
function NoticeEditor({ initial, onClose, onSaved }) {
  const [draft, setDraft] = useState(initial);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isNew = !draft.id;
  const set = (key) => (event) => setDraft((old) => ({ ...old, [key]: event.target.value }));

  async function submit() {
    if (!draft.title.trim()) { setError('The notice needs a title.'); return; }
    const { id, ...fields } = draft;
    setError('');
    setBusy(true);
    try {
      if (!preview) {
        const response = await api.post('/portal/notices/preview', fields);
        setPreview(response.data);
        setBusy(false);
        return;
      }
      if (isNew) await api.post('/portal/notices', fields);
      else await api.put(`/portal/notices/${id}`, fields);
      onSaved();
    } catch (e) {
      setError(e.response?.data?.error || (preview ? 'The notice could not be saved. Try again.' : 'The preview could not be made. Try again.'));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={isNew ? 'New notice' : 'Edit notice'} size="lg" onClose={onClose} onSubmit={submit}
      actions={<>
        <Button onClick={onClose}>Cancel</Button>
        {preview && <Button disabled={busy} onClick={() => { setPreview(null); setError(''); }}>Back to edit</Button>}
        <Button type="submit" kind="primary" busy={busy}>{!preview ? 'Preview' : isNew ? 'Publish' : 'Save'}</Button>
      </>}
    >
      {preview ? <NoticePreview preview={preview} mail={isNew} /> : <>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
          <Field label="Title"><Input value={draft.title} onChange={set('title')} disabled={busy} placeholder="Maintenance on Saturday at 20:00" /></Field>
          <Field label="Kind"><Select value={draft.level} onChange={set('level')} disabled={busy}>{Object.entries(LEVELS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}</Select></Field>
        </div>
        <Field label="Details" optional hint="Markdown works: ### headings, **bold**, lists and [links](https://example.com)."><Textarea rows={8} value={draft.body} onChange={set('body')} disabled={busy} /></Field>
      </>}
      <p className="text-xs text-gray-400">{isNew ? `If mail is set up, publishing also mails everyone who gets ${LEVELS[draft.level].mail}.` : 'Saving changes the portal only. No mail is sent.'}</p>
      <ErrorCallout error={error} />
    </Modal>
  );
}

const VIEWS = [{ value: 'portal', label: 'Portal' }, { value: 'html', label: 'HTML email' }, { value: 'text', label: 'Plain text' }];

function NoticePreview({ preview, mail }) {
  const [view, setView] = useState('portal');
  return (
    <div className="space-y-3">
      {mail && <Segmented label="Preview" options={VIEWS} value={view} onChange={setView} />}
      {view === 'portal' ? <Notice notice={preview} /> : <>
        <p className="text-sm text-gray-100 wrap-anywhere"><span className="text-gray-400">Subject </span>{preview.mail.subject}</p>
        {view === 'html' ? <iframe sandbox="" title="HTML email preview" srcDoc={preview.mail.html} className="h-96 w-full border-0" />
          : <pre className="whitespace-pre-wrap border border-gray-800 bg-gray-950 p-4 text-[13px] text-gray-400 wrap-anywhere">{preview.mail.text}</pre>}
      </>}
    </div>
  );
}
