import { useState } from 'react';
import api from '../../api.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { Input } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button, Row, Rows, Section } from '../sections.jsx';

export default function ProfileSection() {
  const { user } = useAuth();
  const [changing, setChanging] = useState(''); // 'name' or 'password'
  const close = () => setChanging('');
  return (
    <Section title="Profile">
      <Rows>
        <Row title="Username" about={<span className="text-[13px]">{user?.username}</span>}><Button onClick={() => setChanging('name')} aria-label="Change username">Change</Button></Row>
        <Row title="Password" about="At least 12 characters, and used nowhere else."><Button onClick={() => setChanging('password')} aria-label="Change password">Change</Button></Row>
      </Rows>
      {changing === 'name' && <ChangeName onClose={close} />}
      {changing === 'password' && <ChangePassword username={user?.username} onClose={close} />}
    </Section>
  );
}

function useSave(request, onSaved, fallback) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try { await request(); onSaved(); } catch (e) { setError(e.response?.data?.error || fallback); setBusy(false); }
  };
  return { busy, error, setError, save };
}

function ChangeName({ onClose }) {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [username, setUsername] = useState(user?.username || '');
  const { busy, error, save } = useSave(() => api.put('/auth/change-username', { username }), () => {
    setUser((old) => ({ ...old, username }));
    toast.success('Your username is changed.');
    onClose();
  }, 'Your username could not be changed. Try again.');
  return (
    <Modal title="Change username" size="sm" onClose={onClose} onSubmit={save} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={username === user?.username}>Save</Button></>}>
      <Field label="Username" hint="You sign in with it, and others see it."><Input required autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
      <ErrorCallout error={error} />
    </Modal>
  );
}

function ChangePassword({ username, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState({ current: '', next: '', again: '' });
  const set = (key) => (e) => setForm((old) => ({ ...old, [key]: e.target.value }));
  const { busy, error, setError, save } = useSave(() => api.put('/auth/change-password', { currentPassword: form.current, newPassword: form.next }), () => {
    toast.success('Your password is changed.');
    onClose();
  }, 'Your password could not be changed. Try again.');
  const submit = () => (form.next === form.again ? save() : setError('The two new passwords are not the same.'));
  return (
    <Modal title="Change password" size="sm" onClose={onClose} onSubmit={submit} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Save</Button></>}>
      {/* So that a password manager knows whose password it is. */}
      <Input type="hidden" name="username" autoComplete="username" value={username || ''} />
      <Field label="Current password"><Input type="password" required autoComplete="current-password" value={form.current} onChange={set('current')} /></Field>
      <Field label="New password" hint="At least 12 characters."><Input type="password" required minLength={12} autoComplete="new-password" value={form.next} onChange={set('next')} /></Field>
      <Field label="New password again"><Input type="password" required minLength={12} autoComplete="new-password" value={form.again} onChange={set('again')} /></Field>
      <ErrorCallout error={error} />
    </Modal>
  );
}
