import { useAuth } from '../../contexts/AuthContext.jsx';
import AskButton from './AskButton.jsx';

// For somebody without any VM: the two ways to get one.
export default function AskForVm({ className = '' }) {
  const { user } = useAuth();
  const mayCreate = !!(user?.canProvision || user?.canCreateVms);
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {!mayCreate && <AskButton kind="right" wanted={{ right: 'can_provision' }}>Ask to create VMs</AskButton>}
      <AskButton kind="access" wanted={{ what: 'vm' }}>Ask for a VM</AskButton>
    </div>
  );
}
