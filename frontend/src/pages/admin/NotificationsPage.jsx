import { useEffect, useState } from 'react';
import api from '../../api.js';
import MailServerSection from '../../components/admin/MailServerSection.jsx';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, FieldGroup, Input } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import Page from '../../components/Page.jsx';
import { Button, Row, Rows, Section } from '../../components/sections.jsx';
import { Tag } from '../../components/Status.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';

const CATEGORIES = {
  deployment: 'New VMs', backup: 'Backups', alarm: 'VM alarms', lease: 'Leases', health: 'Hosts and hardware', security: 'Security',
  request: 'Requests', notice: 'Notices', energy: 'Electricity',
};
const HOW_TO = 'In Discord: Edit channel, Integrations, Webhooks.';

export default function NotificationsPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const [data, setData] = useState(null); // { channels, events }
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // { channel }, without one for a new one
  const [testing, setTesting] = useState(null);

  const load = async () => {
    try {
      const [channels, events] = await Promise.all([api.get('/notifications/webhooks'), api.get('/notifications/event-types')]);
      setData({ channels: channels.data, events: events.data });
      setError(null);
    } catch (err) { setError(err); }
  };
  useEffect(() => { load(); }, []);

  const remove = async (channel) => {
    if (!await confirm({ title: `Delete ${channel.name}?`, message: 'The portal posts nothing to it any more. To bring it back you need its webhook address again.', confirmLabel: 'Delete', danger: true })) return;
    try {
      await api.delete(`/notifications/webhooks/${channel.id}`);
      toast.success(`Deleted ${channel.name}.`);
      load();
    } catch (err) { toast.error(err.response?.data?.error || `${channel.name} could not be deleted.`); }
  };
  const test = async (channel) => {
    setTesting(channel.id);
    try {
      await api.post(`/notifications/webhooks/${channel.id}/test`);
      toast.success(`Posted a test to ${channel.name}.`);
    } catch (err) { toast.error(`${channel.name}: ${err.response?.data?.error || 'Discord did not answer.'}`); }
    finally { setTesting(null); }
  };

  const posts = ({ eventTypes }) => {
    if (eventTypes.length === 0) return <span className="text-yellow-400">No events are chosen, so nothing is posted.</span>;
    if (data.events.every((event) => eventTypes.includes(event.key))) return 'Every event';
    return eventTypes.map((key) => data.events.find((event) => event.key === key)?.label || key).join(', ');
  };

  return (
    <Page title="Notifications" about="How the portal tells people what has happened." width="form">
      <MailServerSection />
      <Section title="Discord channels" about="Everyone in a channel can read what is posted there." actions={<Button onClick={() => setEditing({})} disabled={!data}>Add a channel</Button>}>
        <ErrorCallout error={error} fallback="The channels could not be loaded." />
        {!data && !error && <Loading label="Loading the channels…" rows={2} />}
        {data?.channels.length === 0 && <Empty title="No channels yet">Make a webhook for a channel and give its address to the portal. {HOW_TO}</Empty>}
        {data?.channels.length > 0 && (
          <Rows>
            {data.channels.map((channel) => (
              <Row key={channel.id} title={<>{channel.name}{!channel.enabled && <Tag className="ml-2">off</Tag>}</>}
                about={<><span className="block font-mono wrap-anywhere">{channel.urlHint}</span><span className="mt-0.5 block">{posts(channel)}</span></>}>
                <Button size="small" onClick={() => test(channel)} busy={testing === channel.id}>Send a test</Button>
                <Button size="small" onClick={() => setEditing({ channel })}>Change</Button>
                <Button size="small" kind="danger" onClick={() => remove(channel)}>Delete</Button>
              </Row>
            ))}
          </Rows>
        )}
      </Section>
      {editing && <ChannelModal channel={editing.channel} events={data.events} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </Page>
  );
}

function ChannelModal({ channel, events, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: channel?.name || '', url: '', enabled: channel ? channel.enabled : true });
  const [chosen, setChosen] = useState(() => new Set(channel?.eventTypes || events.map((event) => event.key)));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const toggle = (key, on) => setChosen((current) => { const next = new Set(current); if (on) next.add(key); else next.delete(key); return next; });
  const groups = Map.groupBy(events, (event) => event.category);

  const save = async () => {
    setBusy(true);
    setError(null);
    // The address is never sent back to the browser, so it only goes along when a new one was typed.
    const body = { name: form.name, eventTypes: [...chosen], enabled: form.enabled, ...(form.url.trim() && { url: form.url.trim() }) };
    try {
      await (channel ? api.put(`/notifications/webhooks/${channel.id}`, body) : api.post('/notifications/webhooks', body));
      toast.success(`${form.name} saved.`);
      onSaved();
    } catch (err) { setError(err); setBusy(false); }
  };

  return (
    <Modal title={channel ? `Change ${channel.name}` : 'Add a Discord channel'} onClose={onClose} onSubmit={save} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="primary" busy={busy}>{channel ? 'Save' : 'Add channel'}</Button>
    </>}>
      <Field label="Name"><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required placeholder="#lab-alerts" autoFocus /></Field>
      <Field label="Webhook address" optional={!!channel} hint={channel ? 'Leave it empty to keep the one you have.' : `${HOW_TO} Whoever knows the address can post to the channel, so it is stored encrypted.`}>
        <Input mono type="password" value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} required={!channel} autoComplete="off" placeholder="https://discord.com/api/webhooks/…" />
      </Field>
      <Checkbox checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} label="Post to this channel" />
      {[...groups].map(([category, entries]) => (
        <FieldGroup key={category} title={CATEGORIES[category] || category}>
          {entries.map((event) => <Checkbox key={event.key} checked={chosen.has(event.key)} onChange={(change) => toggle(event.key, change.target.checked)} label={event.label} />)}
        </FieldGroup>
      ))}
      <ErrorCallout error={error} fallback="The channel could not be saved." />
    </Modal>
  );
}
