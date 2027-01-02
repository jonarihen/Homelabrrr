import { useEffect, useState } from 'react';
import api from '../../api.js';
import CopyLine from '../CopyLine.jsx';

export const SCOPE_LABELS = { read: 'Read data', 'vm:operate': 'Operate VMs', 'infrastructure:write': 'Change infrastructure', admin: 'Administer the portal' };

const address = () => `${window.location.origin}/api`;
/** The shortest thing to try with a token. */
export const tryIt = (token) => `curl -H 'Authorization: Bearer ${token}' ${address()}/vms`;

/** Where the API is, and what a token with these rights may call there. `only="calls"` leaves out where. */
export default function ApiGuide({ scopes, only }) {
  const [guide, setGuide] = useState([]);
  useEffect(() => { api.get('/auth/tokens/guide').then(({ data }) => setGuide(data)).catch(() => {}); }, []);
  // The admin right contains the others.
  const covered = guide.filter(({ scope }) => scopes.includes(scope) || scopes.includes('admin'));
  return (
    <div className="space-y-4">
      {only !== 'calls' && (
        <div>
          <p className="mb-1.5 text-xs text-gray-400">Address of the API</p>
          <CopyLine text={address()} />
        </div>
      )}
      {covered.length > 0 && (
        <details className="border border-gray-800 bg-gray-900">
          <summary className="cursor-pointer px-4 py-3 text-sm text-gray-100 hover:bg-gray-800 pointer-coarse:min-h-11">What a token with these rights can call</summary>
          <div className="space-y-5 border-t border-gray-800 p-4">
            <p className="text-xs text-gray-400">These are the calls people ask for most. Send and receive JSON. A token can never do more than you can yourself.</p>
            {covered.map(({ scope, rule, calls }) => (
              <section key={scope}>
                <h3 className="text-sm font-medium text-gray-100">{SCOPE_LABELS[scope] || scope}</h3>
                <p className="mt-0.5 break-words text-xs text-gray-400">{rule}.</p>
                <ul className="mt-2 divide-y divide-gray-800">
                  {calls.map(({ method, path, about, body }) => (
                    <li key={method + path} className="py-2 text-xs">
                      <code className="break-all font-mono text-gray-100">{method} {path}</code>
                      <p className="mt-0.5 text-gray-400">{about}</p>
                      {body && <code className="mt-0.5 block break-all font-mono text-gray-300">{JSON.stringify(body)}</code>}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
