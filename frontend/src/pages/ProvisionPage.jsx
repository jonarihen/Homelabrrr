import { useEffect, useState } from 'react';
import { Empty, Loading } from '../components/Callout.jsx';
import Layout from '../components/Layout.jsx';
import Page from '../components/Page.jsx';
import PrereqCallout from '../components/PrereqCallout.jsx';
import AskButton from '../components/requests/AskButton.jsx';
import { Segmented } from '../components/Tabs.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import api from '../api.js';
import EmptyForm from './provision/EmptyForm.jsx';
import ImageForm from './provision/ImageForm.jsx';
import { Progress, Recent } from './provision/Jobs.jsx';
import TemplateForm from './provision/TemplateForm.jsx';

const WAYS = {
  image: { label: 'Cloud image', Form: ImageForm },
  template: { label: 'Template', Form: TemplateForm },
  create: { label: 'From scratch', Form: EmptyForm },
};

export default function ProvisionPage() {
  const { user } = useAuth();
  const isAdmin = !!user?.isAdmin;
  const canProvision = isAdmin || user?.canProvision;
  const canCreate = isAdmin || user?.canCreateVms;
  // The quickest way comes first.
  const open = [...(canProvision ? ['image', 'template'] : []), ...(canCreate ? ['create'] : [])];

  const [way, setWay] = useState(open[0]);
  const [job, setJob] = useState(null); // the VM that is being created
  const [round, setRound] = useState(0); // a new one starts with an empty form
  const [quota, setQuota] = useState(null); // the person's limits and what they use, and the lease of a new VM
  const [vlans, setVlans] = useState(); // undefined while they load, null when they could not be
  const [users, setUsers] = useState([]);
  const [keys, setKeys] = useState([]);
  const allowed = open.length > 0;

  useEffect(() => {
    if (!allowed || job) return; // anew after every VM: it has taken its part of the limits
    api.get('/provision/quota').then((r) => setQuota(r.data)).catch(() => {});
  }, [allowed, job]);
  useEffect(() => {
    if (!allowed) return;
    api.get('/vms/my-vlans').then((r) => setVlans(r.data)).catch(() => setVlans(null));
    // Keys without a public half stay in the list, so that somebody can see why
    // theirs is not offered.
    api.get('/ssh/keys').then((r) => setKeys(r.data || [])).catch(() => {});
    if (isAdmin) api.get('/admin/users').then((r) => setUsers(r.data)).catch(() => {});
  }, [allowed, isAdmin]);

  if (!allowed) {
    return (
      <Layout>
        <Page title="New VM" width="form">
          <Empty title="Your account cannot create VMs yet" action={<AskButton kind="right" wanted={{ right: 'can_provision' }} buttonKind="primary">Ask to create VMs</AskButton>}>An administrator has to allow it.</Empty>
        </Page>
      </Layout>
    );
  }

  const { Form } = WAYS[way];
  const limited = quota?.limits && Object.values(quota.limits).some((limit) => limit != null);
  const ways = open.length > 1 && <Segmented label="Start from" options={open.map((value) => ({ value, label: WAYS[value].label }))} value={way} onChange={setWay} />;
  return (
    <Layout>
      <Page title="New VM" width="form" actions={limited && !job && <AskButton kind="quota">Ask for a higher limit</AskButton>}>
        {job && <Progress job={job} onAnother={({ failed }) => { setJob(null); if (!failed) setRound(round + 1); }} />}
        {/* Every VM of a member is on one of their networks, so without one nothing else matters. */}
        {!isAdmin && vlans === undefined ? <Loading /> : !isAdmin && vlans?.length === 0 ? (
          <PrereqCallout title="You have no network yet" detail="Every VM you create is on one of your networks." ask={{ kind: 'access', wanted: { what: 'network' }, label: 'Ask for a network' }} />
        ) : (
          // Stays while the VM is being created: if that fails, nothing has to be typed again.
          <div hidden={!!job}><Form key={round} ways={ways} mine={{ user, isAdmin, vlans, users, keys, setKeys }} quota={quota} onStarted={setJob} /></div>
        )}
        {!job && <Recent />}
      </Page>
    </Layout>
  );
}
