import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Page from '../../components/Page.jsx';
import Status, { Tag } from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { Button } from '../../components/sections.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { displayNode } from '../../utils/nodeRef.js';
import CloudImages from './templates/CloudImages.jsx';
import IsoImages from './templates/IsoImages.jsx';
import TemplateModal from './templates/TemplateModal.jsx';

const memory = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB` : `${mb} MB`);

/** What new VMs are made from: templates, the cloud images behind them, and ISO images. */
export default function TemplatesPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const [templates, setTemplates] = useState(null);
  const [form, setForm] = useState(null); // { template } while the dialog is open, without one to add
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/provision/admin/templates');
      setTemplates(data); setError('');
    } catch (err) { setError(err.response?.data?.error || 'The templates could not be loaded. Reload the page to try again.'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const remove = async ({ id, name }) => {
    if (!await confirm({ title: `Remove ${name}?`, message: 'Nobody can make new VMs from it any more. The VM behind it stays in Proxmox, and so do the VMs that were made from it.', confirmLabel: 'Remove', danger: true })) return;
    try { await api.delete(`/provision/admin/templates/${id}`); load(); }
    catch (err) { toast.error(err.response?.data?.error || `Could not remove ${name}. Try again.`); }
  };

  return (
    <Page title="Templates" about="What new VMs are made from." actions={<Button kind="primary" onClick={() => setForm({})}>Add template</Button>}>
      <ErrorCallout error={error} />
      {!templates && !error && <Loading label="Loading the templates…" />}
      {templates && (
        <Table
          label="Templates" rows={templates}
          empty={<Empty title="No templates yet">Offer a VM of Proxmox as a template, or make one from a cloud image below.</Empty>}
          columns={[
            {
              key: 'name', title: 'Template', render: (template) => <>
                {template.name}{template.cloud_init && <Tag className="ml-2 font-normal">cloud-init</Tag>}
                {template.description && <span className="mt-0.5 block text-xs font-normal text-gray-400">{template.description}</span>}
              </>,
            },
            { key: 'enabled', title: 'State', render: (template) => (template.enabled ? <Status tone="ok">Offered</Status> : <Status tone="off">Not offered</Status>) },
            { key: 'source', title: 'Copy of', mono: true, className: 'whitespace-nowrap', render: (template) => `${displayNode(template.node)} / ${template.vmid}` },
            { key: 'size', title: 'Size', render: (template) => `${template.default_cores} ${template.default_cores === 1 ? 'core' : 'cores'}, ${memory(template.default_memory)}, ${template.default_disk_gb} GB disk` },
            { key: 'default_storage', title: 'Storage', mono: true },
          ]}
          actions={(template) => <>
            <Button size="small" onClick={() => setForm({ template })}>Edit</Button>
            <Button size="small" kind="danger" onClick={() => remove(template)}>Remove</Button>
          </>}
        />
      )}
      <CloudImages onTemplatesChanged={load} />
      <IsoImages />
      {form && <TemplateModal template={form.template} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}
    </Page>
  );
}
