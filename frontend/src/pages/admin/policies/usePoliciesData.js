import { useState, useEffect, useCallback } from 'react';
import api from '../../../api.js';

const NOTHING = { vlans: [], policies: [], error: '', busy: true }; // not asked yet

// Firewall list, the selected firewall, and that firewall's synced VLANs and policies.
export default function usePoliciesData() {
  const [firewalls, setFirewalls] = useState([]);
  const [selectedFw, setSelectedFw] = useState(null);
  // Kept by firewall: what belongs to one is never shown, or deleted, on another.
  const [loaded, setLoaded] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/admin/firewalls').then(r => {
      setFirewalls(r.data || []);
      if (r.data.length > 0) setSelectedFw(r.data[0].id);
      setLoading(false);
    }).catch((err) => { setError(err.response?.data?.error || 'The firewalls could not be loaded. Reload the page to try again.'); setLoading(false); });
  }, []);

  const loadData = useCallback(() => {
    if (!selectedFw) return;
    const keep = (what) => setLoaded((all) => ({ ...all, [selectedFw]: { ...NOTHING, ...all[selectedFw], ...what } }));
    keep({ busy: true });
    Promise.all([
      api.get('/admin/vlans'),
      api.get(`/admin/policies?firewallId=${selectedFw}`),
    ]).then(([vlansRes, policiesRes]) => {
      const allVlans = vlansRes.data || [];
      // Keep only VLANs synced to this firewall, with the subnet that sync provisioned.
      const syncedVlans = allVlans.flatMap(v => {
        const sync = v.firewallSync?.find(s => String(s.firewallId) === String(selectedFw));
        return sync ? [{ ...v, fwSubnet: sync.subnet || v.subnet?.network || '' }] : [];
      });
      keep({ vlans: syncedVlans, policies: policiesRes.data || [], error: '', busy: false });
    }).catch((err) => {
      keep({ error: err.response?.data?.error || 'The rules of this firewall could not be loaded. Reload the page to try again.', busy: false });
    });
  }, [selectedFw]);

  useEffect(() => {
    if (!selectedFw) return;
    loadData();
  }, [selectedFw, loadData]);

  const { vlans, policies, error: ruleError, busy: policiesLoading } = loaded[selectedFw] || NOTHING;
  return { firewalls, selectedFw, setSelectedFw, vlans, policies, loading, policiesLoading, error: error || ruleError, loadData };
}
