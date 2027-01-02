import { useCallback, useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import api from '../../api.js';
import Page from '../../components/Page.jsx';
import Tabs from '../../components/Tabs.jsx';
import ElectricityBillsPanel from './ElectricityBillsPanel.jsx';
import ElectricityMeterPanel from './ElectricityMeterPanel.jsx';
import ElectricityMonthPanel from './ElectricityMonthPanel.jsx';
import ElectricityPricingPanel from './ElectricityPricingPanel.jsx';
import ExtraLabLoadsPanel from './ExtraLabLoadsPanel.jsx';

const BASE = '/admin/energy-data';
const TABS = [
  { key: 'meter', label: 'Meter', Panel: ElectricityMeterPanel },
  { key: 'prices', label: 'Prices', Panel: ElectricityPricingPanel },
  { key: 'months', label: 'Monthly cost', Panel: ElectricityMonthPanel },
  { key: 'bills', label: 'Bills', Panel: ElectricityBillsPanel },
  { key: 'extra-loads', label: 'Extra loads', Panel: ExtraLabLoadsPanel },
];

export default function EnergyDataPage() {
  const { tab: requested = 'meter' } = useParams();
  // Prices, months and bills all belong to a contract. `null` until they are loaded.
  const [contracts, setContracts] = useState(null);
  const [contractsFailed, setContractsFailed] = useState(false);
  const loadContracts = useCallback(() => api.get('/admin/electricity-pricing/contracts')
    .then(({ data }) => { setContracts(data); setContractsFailed(false); })
    .catch(() => setContractsFailed(true)), []);
  useEffect(() => { loadContracts(); }, [loadContracts]);

  const tab = TABS.find((item) => item.key === requested);
  if (!tab) return <Navigate to={BASE} replace />;
  return (
    <Page
      title="Energy data"
      about="The meter, the contract and the bills behind the lab’s electricity cost. Household readings are private and never count as server use."
      tabs={<Tabs label="Energy data" items={TABS.map(({ key, label }) => ({ to: key === 'meter' ? BASE : `${BASE}/${key}`, label, end: key === 'meter' }))} />}
    >
      <tab.Panel contracts={contracts} contractsFailed={contractsFailed} onContractsChanged={loadContracts} />
    </Page>
  );
}
