import { Fragment } from 'react';
import { TextLink } from './sections.jsx';

/** Whose VM it is, as far as the server tells this person. A name leads to the account for those who may open it. */
export default function VmOwners({ vm, you = 'you' }) {
  if (!vm.owners) return vm.mine ? you : null;
  if (!vm.owners.length) return 'nobody';
  return vm.owners.map((owner, i) => (
    <Fragment key={owner.name}>
      {i > 0 && ', '}
      {owner.you ? you : owner.id
        ? <TextLink to={`/admin/users?user=${owner.id}`} onClick={(e) => e.stopPropagation()}>{owner.name}</TextLink>
        : owner.name}
    </Fragment>
  ));
}
