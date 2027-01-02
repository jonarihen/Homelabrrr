import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api.js';
import Callout, { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Input, Select, Switch } from '../../components/Field.jsx';
import Page from '../../components/Page.jsx';
import { Button, Panel } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import When from '../../components/When.jsx';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import { actionChoices, actionLabel, readable, wentWrong } from '../../utils/auditLog.js';
import { localDayStart } from '../../utils/localDay.js';

const PAGE_SIZE = 50;
const NO_SEARCH = { user: '', about: '' };
const PLAIN_TYPING = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false };

const What = ({ row }) => (wentWrong(row) ? <Status tone="danger" className="text-left text-sm">{actionLabel(row.action)}{/failed/i.test(actionLabel(row.action)) ? '' : ', failed'}</Status> : actionLabel(row.action));

const COLUMNS = [
  {
    key: 'action', title: 'What',
    // On a phone who and when are one line under it instead of a row each.
    render: (row) => <><What row={row} /><span className="mt-0.5 block text-xs font-normal text-gray-400 md:hidden">{row.username}, <When at={row.created_at} exact seconds />{row.ip && `, from ${row.ip}`}</span></>,
  },
  { key: 'username', title: 'Who', hideOnPhone: true },
  { key: 'created_at', title: 'When', hideOnPhone: true, render: (row) => <When at={row.created_at} exact seconds className="whitespace-nowrap" /> },
  // Somebody who signs in is their own target.
  { key: 'target', title: 'Target', render: (row) => row.target !== row.username && readable(row.target) },
  { key: 'detail', title: 'Detail', render: (row) => readable(row.detail) },
  { key: 'ip', title: 'Address', mono: true, hideOnPhone: true },
];

export default function AuditLogPage() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null); // { rows, total } of the page that was asked for last
  const [page, setPage] = useState(1);
  const [action, setAction] = useState(() => params.get('action') || '');
  const [actions, setActions] = useState([]);
  const [typed, setTyped] = useState(NO_SEARCH); // as it stands in the fields
  const [search, setSearch] = useState(NO_SEARCH); // what the list is filtered by
  const [technical, setTechnical] = useState(false);
  const [days, setDays] = useState({ from: '', to: '' });
  const [filtering, setFiltering] = useState(false); // the filters are folded away on a phone
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState(null);
  const list = useRef(null);

  // The history of one thing, from a link such as the one on the page of roles.
  const target = params.get('target') || '';
  const targetRef = params.get('targetRef') || '';
  const byName = params.get('legacy') === 'true';

  // Shared by the list and the export, so that both have the same entries.
  const filters = useMemo(() => ({
    ...(action && { action }),
    ...(search.user && { user: search.user }),
    ...(search.about && { about: search.about }),
    ...(!technical && { technical: 'false' }),
    ...(days.from && { from: localDayStart(days.from) }),
    ...(days.to && { to: localDayStart(days.to, 1) }),
    ...(target && { target }),
    ...(targetRef && { targetRef }),
    ...(byName && { legacy: 'true' }),
  }), [action, search, technical, days, target, targetRef, byName]);
  const on = [action, search.user, search.about, days.from, days.to].filter(Boolean).length;

  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const reply = await api.get('/admin/audit-log', { params: { page, limit: PAGE_SIZE, ...filters } });
      if (mine === latest.current) setData(reply.data);
    } catch (err) {
      if (mine === latest.current) setError(err);
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [page, filters]);
  useEffect(() => { load(); }, [load]);

  // Every action that was ever recorded, not a list kept by hand.
  useEffect(() => {
    api.get('/admin/audit-log/actions').then((reply) => setActions(Array.isArray(reply.data) ? reply.data : [])).catch(() => {});
  }, []);

  const exportCsv = async () => {
    setExporting(true);
    try {
      // Through the api module, so that an expired session leads to the sign-in and a failure is not saved as a file.
      const reply = await api.get('/admin/audit-log.csv', { params: filters, responseType: 'blob' });
      const url = URL.createObjectURL(reply.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'audit-log.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch { toast.error('The audit log could not be exported. Try again.'); }
    finally { setExporting(false); }
  };

  const filter = (change) => { change(); setPage(1); };
  const applySearch = () => {
    const next = { user: typed.user.trim(), about: typed.about.trim() };
    if (next.user !== search.user || next.about !== search.about) filter(() => setSearch(next));
  };
  const clearFilters = () => filter(() => { setTyped(NO_SEARCH); setSearch(NO_SEARCH); setAction(''); setDays({ from: '', to: '' }); });
  const showEverything = () => filter(() => {
    const rest = new URLSearchParams(params);
    for (const key of ['target', 'targetRef', 'label', 'legacy']) rest.delete(key);
    setParams(rest);
  });
  const turnTo = (next) => { setPage(next); list.current?.scrollIntoView({ block: 'start' }); };

  const pages = Math.max(1, Math.ceil((data?.total || 0) / PAGE_SIZE));
  return (
    <Page
      title="Audit log" about="Who did what, newest first."
      actions={<>
        <Button className="md:hidden" onClick={() => setFiltering(!filtering)} aria-expanded={filtering}>Filter{on > 0 && `, ${on} on`}</Button>
        <Button onClick={exportCsv} busy={exporting}>Export CSV</Button>
      </>}
    >
      {(target || targetRef) && (
        <Callout tone={byName ? 'warning' : 'info'} title={`Only entries about ${params.get('label') || targetRef || target}`} actions={<Button size="small" onClick={showEverything}>Show everything</Button>}>
          {byName && 'These were recorded by name. Some may be about an earlier role with the same name, so look at the dates.'}
        </Callout>
      )}

      <Panel className={filtering ? '' : 'max-md:hidden'}>
        <form aria-label="Filter" className="space-y-4" onSubmit={(event) => { event.preventDefault(); applySearch(); }}>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <Field label="Who"><Input value={typed.user} onChange={(event) => setTyped({ ...typed, user: event.target.value })} onBlur={applySearch} placeholder="User name" {...PLAIN_TYPING} /></Field>
            <Field label="VM or target"><Input value={typed.about} onChange={(event) => setTyped({ ...typed, about: event.target.value })} onBlur={applySearch} placeholder="104 or a name" {...PLAIN_TYPING} /></Field>
            <Field label="What" className="col-span-2 lg:col-span-1">
              <Select value={action} onChange={(event) => filter(() => setAction(event.target.value))}>
                <option value="">Everything</option>
                {/* One that a link asks for can be chosen before the list is there. */}
                {actionChoices(action ? [action, ...actions] : actions).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </Select>
            </Field>
            <Field label="From"><Input type="date" value={days.from} max={days.to || undefined} onChange={(event) => filter(() => setDays({ ...days, from: event.target.value }))} /></Field>
            <Field label="To, this day included"><Input type="date" value={days.to} min={days.from || undefined} onChange={(event) => filter(() => setDays({ ...days, to: event.target.value }))} /></Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Switch checked={technical} onChange={(event) => filter(() => setTechnical(event.target.checked))}
              label={<span>Show technical entries<span className="mt-0.5 block max-w-xl text-xs text-gray-400">Every request that could change something, also those that were refused.</span></span>} />
            <div className="flex flex-wrap gap-2">
              {on > 0 && <Button onClick={clearFilters}>Clear filters</Button>}
              <Button type="submit">Search</Button>
            </div>
          </div>
        </form>
      </Panel>

      <ErrorCallout error={error} fallback="The audit log could not be loaded." />
      {!data && loading && <Loading label="Loading the audit log…" rows={8} />}
      {data && (
        <div ref={list} aria-busy={loading} className={`scroll-mt-4 ${loading ? 'opacity-60' : ''}`}>
          <Table label="Audit log" columns={COLUMNS} rows={data.rows} empty={<Empty title="No entries" action={on > 0 && <Button onClick={clearFilters}>Clear filters</Button>}>{on > 0 && 'Nothing matches these filters.'}</Empty>}>
            <span role="status">{data.total} {data.total === 1 ? 'entry' : 'entries'}{pages > 1 && `, page ${page} of ${pages}`}</span>
            {pages > 1 && (
              <span className="flex gap-2">
                <Button size="small" onClick={() => turnTo(page - 1)} disabled={page <= 1}>Previous</Button>
                <Button size="small" onClick={() => turnTo(page + 1)} disabled={page >= pages}>Next</Button>
              </span>
            )}
          </Table>
        </div>
      )}
    </Page>
  );
}
