import { useState } from 'react';
import api from '../api.js';
import { useToast } from '../contexts/FeedbackContext.jsx';

/** Has the portal make a key pair. `onCreated` gets it as GET /ssh/keys lists it. */
export default function useCreateSshKey(onCreated) {
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const create = async () => {
    setCreating(true);
    try {
      const { data } = await api.post('/ssh/keys/create');
      onCreated(data);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not create the key. Try again.');
    } finally { setCreating(false); }
  };
  return { creating, create };
}
