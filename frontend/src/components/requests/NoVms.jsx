import { useAuth } from '../../contexts/AuthContext.jsx';
import { Empty } from '../Callout.jsx';
import { Button, TextLink } from '../sections.jsx';
import AskButton from './AskButton.jsx';

// For somebody without any VM: how to get the first one.
export default function NoVms() {
  const { user } = useAuth();
  if (user?.isAdmin || user?.canProvision || user?.canCreateVms) {
    return (
      <Empty title="You have no VM yet" action={<Button kind="primary" to="/provision">Create your first VM</Button>}>
        You can create one yourself. It shows up here when it is ready.
      </Empty>
    );
  }
  return (
    <Empty title="You have no VM yet" action={<><AskButton kind="right" wanted={{ right: 'can_provision' }}>Ask to create VMs</AskButton><AskButton kind="access" wanted={{ what: 'vm' }}>Ask for a VM</AskButton></>}>
      <p>An administrator can assign you a VM, or let you create your own.</p>
      <p className="mt-1">Until then, you can <TextLink to="/ssh-keys">add the SSH key</TextLink> you will sign in with.</p>
    </Empty>
  );
}
