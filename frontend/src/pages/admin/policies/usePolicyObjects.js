import { useState, useEffect, useCallback } from 'react';
import api from '../../../api.js';

const NOTHING = { addressObjects: [], serviceObjects: [], objectsError: '', objectsLoading: true }; // not asked yet

// The firewall's named addresses and services, read when `open`.
export default function usePolicyObjects({ selectedFw, open }) {
  const [loaded, setLoaded] = useState({}); // by firewall, as in usePoliciesData

  const loadObjects = useCallback(() => {
    if (!selectedFw) return;
    const keep = (what) => setLoaded((all) => ({ ...all, [selectedFw]: { ...NOTHING, ...all[selectedFw], ...what } }));
    keep({ objectsLoading: true });
    Promise.all([
      api.get(`/admin/objects/addresses?firewallId=${selectedFw}`),
      api.get(`/admin/objects/services?firewallId=${selectedFw}`),
    ]).then(([addrRes, svcRes]) => {
      keep({ addressObjects: addrRes.data || [], serviceObjects: svcRes.data || [], objectsError: '', objectsLoading: false });
    }).catch((err) => {
      keep({ objectsError: err.response?.data?.error || 'The firewall did not answer. Reload the page to try again.', objectsLoading: false });
    });
  }, [selectedFw]);

  useEffect(() => { if (open) loadObjects(); }, [open, loadObjects]);

  return { ...(loaded[selectedFw] || NOTHING), loadObjects };
}
