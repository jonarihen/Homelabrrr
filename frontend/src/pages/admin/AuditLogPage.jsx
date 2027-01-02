import { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api.js';
import useDocumentTitle from '../../hooks/useDocumentTitle.js';
import Field from '../../components/Field.jsx';
import { Button } from '../../components/sections.jsx';
import { localDayStart } from '../../utils/localDay.js';

const inputCls = 'w-full bg-gray-800 border border-gray-700 text-gray-200 text-sm px-3 py-2 focus:outline-none focus:border-orange-600';
// On a phone each entry is a small block instead of a row wider than the screen.
const cellCls = 'px-4 py-3 align-top max-sm:block max-sm:py-0.5 max-sm:empty:hidden';

function actionBadgeClass(action) {
  if (action === 'login') return 'bg-green-500/15 text-green-400 border-green-500/20';
  if (/failed|delete/.test(action)) return 'bg-red-500/15 text-red-400 border-red-500/20';
  if (/^vm_|^backup_|^vlan_/.test(action)) return 'bg-blue-500/15 text-blue-400 border-blue-500/20';
  if (/^admin_/.test(action)) return 'bg-yellow-500/15 text-yellow-400 border-yellow-500/20';
  return 'bg-gray-500/15 text-gray-400 border-gray-500/20';
}

export default function AuditLogPage() {
  useDocumentTitle('Audit Log');

  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(50);
  const [actionFilter, setActionFilter] = useState(() => searchParams.get('action') || '');
  const [actionTypes, setActionTypes] = useState([]);
  const [typed, setTyped] = useState({ user: '', about: '' }); // as it stands in the fields
  const [search, setSearch] = useState({ user: '', about: '' }); // what the list is filtered by
  const [technical, setTechnical] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const targetFilter = searchParams.get('target') || '';
  const targetRefFilter = searchParams.get('targetRef') || '';
  const legacyFilter = searchParams.get('legacy') === 'true';
  const filterLabel = searchParams.get('label') || targetRefFilter || targetFilter;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const totalPages = Math.max(1, Math.ceil(total / limit));

  // Shared by the page query and the CSV export link so both apply the same filters.
  const filterParams = useMemo(() => {
    const params = {};
    if (actionFilter) params.action = actionFilter;
    if (search.user) params.user = search.user;
    if (search.about) params.about = search.about;
    if (!technical) params.technical = 'false';
    if (fromDate) params.from = localDayStart(fromDate);
    if (toDate) params.to = localDayStart(toDate, 1);
    if (targetFilter) params.target = targetFilter;
    if (targetRefFilter) params.targetRef = targetRefFilter;
    if (legacyFilter) params.legacy = 'true';
    return params;
  }, [actionFilter, search, technical, fromDate, toDate, targetFilter, targetRefFilter, legacyFilter]);
  const exportCsv = async () => {
    setError('');
    try {
      // Through the api module so a 401 redirects to login and failures are shown, not saved as a file.
      const { data } = await api.get('/admin/audit-log.csv', { params: filterParams, responseType: 'blob' });
      const url = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'audit-log.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e.response?.data instanceof Blob ? 'Export failed' : (e.response?.data?.error || 'Export failed'));
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/admin/audit-log', { params: { page, limit, ...filterParams } });
      setRows(res.data.rows);
      setTotal(res.data.total);
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to load audit log');
    } finally {
      setLoading(false);
    }
  }, [page, limit, filterParams]);

  useEffect(() => { load(); }, [load]);

  // The dropdown lists every action actually recorded, not a hand-kept subset.
  useEffect(() => {
    api.get('/admin/audit-log/actions').then((r) => setActionTypes(Array.isArray(r.data) ? r.data : [])).catch(() => {});
  }, []);

  const applySearch = () => {
    const next = { user: typed.user.trim(), about: typed.about.trim() };
    if (next.user === search.user && next.about === search.about) return;
    setSearch(next);
    setPage(1);
  };

  const clearFilters = () => {
    setTyped({ user: '', about: '' });
    setSearch({ user: '', about: '' });
    setActionFilter('');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const clearTarget = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('target');
    next.delete('targetRef');
    next.delete('label');
    next.delete('legacy');
    setSearchParams(next);
    setPage(1);
  };

  return (
    <div className="p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="aaris-display text-xl text-gray-100">Audit Log</h1>
          <p className="text-sm text-gray-400 mt-1">Who did what, newest first. {total} {total === 1 ? 'entry' : 'entries'}{technical ? '' : ', technical ones left out'}.</p>
        </div>
        <Button onClick={exportCsv}>Export CSV</Button>
      </div>

      <form
        onSubmit={(e) => { e.preventDefault(); applySearch(); }}
        className="border border-gray-800 bg-gray-900 p-4 space-y-4"
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Field label="User">
            <input type="text" value={typed.user} onChange={(e) => setTyped({ ...typed, user: e.target.value })} onBlur={applySearch}
              placeholder="Name" autoCapitalize="none" autoCorrect="off" spellCheck={false} className={inputCls} />
          </Field>
          <Field label="VM or target">
            <input type="text" value={typed.about} onChange={(e) => setTyped({ ...typed, about: e.target.value })} onBlur={applySearch}
              placeholder="104 or a name" autoCapitalize="none" autoCorrect="off" spellCheck={false} className={inputCls} />
          </Field>
          <div className="col-span-2 lg:col-span-1">
            <Field label="Action">
              <select value={actionFilter} onChange={(e) => { setActionFilter(e.target.value); setPage(1); }} className={inputCls}>
                <option value="">All actions</option>
                {/* Keep a deep-linked action selectable even before the list loads. */}
                {[...new Set([...(actionFilter ? [actionFilter] : []), ...actionTypes])].map(a => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="From">
            <input type="date" value={fromDate} max={toDate || undefined} onChange={(e) => { setFromDate(e.target.value); setPage(1); }} className={inputCls} />
          </Field>
          <Field label="To, this day included">
            <input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => { setToDate(e.target.value); setPage(1); }} className={inputCls} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex max-w-2xl cursor-pointer items-start gap-2.5 text-sm text-gray-300">
            <input type="checkbox" checked={technical} onChange={(e) => { setTechnical(e.target.checked); setPage(1); }} className="mt-0.5" />
            <span>
              Show technical entries
              <span className="block text-xs text-gray-400">Every request that could change something, including refused and failed ones. Most also have an entry of their own.</span>
            </span>
          </label>
          <div className="flex flex-wrap gap-2">
            {(search.user || search.about || actionFilter || fromDate || toDate) && <Button onClick={clearFilters}>Clear filters</Button>}
            <Button type="submit">Search</Button>
          </div>
        </div>
      </form>

      {(targetFilter || targetRefFilter) && (
        <Button onClick={clearTarget} title="Show everything again">
          {legacyFilter ? 'Legacy name match' : 'Target'}: <span className="font-mono text-white">{filterLabel}</span> ✕
        </Button>
      )}

      {legacyFilter && (
        <p className="text-xs text-amber-300 bg-amber-900/20 border border-amber-800/40 rounded-lg px-3 py-2">
          Legacy role events were recorded by name, not ID. These entries may include a different role that once used this name; verify dates before relying on them.
        </p>
      )}

      {error && (
        <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 text-sm text-red-400">
          {error}
        </div>
      )}

      <div className="bg-gray-900 border border-gray-800 overflow-x-auto">
        <table className="w-full max-sm:block">
          <thead className="max-sm:hidden">
            <tr className="bg-gray-800/50">
              {['Time', 'User', 'Action', 'Target', 'Detail', 'IP'].map((name) => (
                <th key={name} className="text-left text-xs font-medium text-gray-400 uppercase tracking-wider px-4 py-3">{name}</th>
              ))}
            </tr>
          </thead>
          <tbody className="max-sm:block">
            {loading || rows.length === 0 ? (
              <tr className="max-sm:block">
                <td colSpan="6" className="px-4 py-8 text-center text-gray-400 text-sm max-sm:block">{loading ? 'Loading…' : 'No entries found.'}</td>
              </tr>
            ) : (
              rows.map(row => (
                <tr key={row.id} className="border-b border-gray-800/50 hover:bg-gray-800/20 transition-colors max-sm:block max-sm:py-3">
                  <td className={`${cellCls} text-xs text-gray-400 whitespace-nowrap max-sm:float-right`} title={row.created_at}>{new Date(row.created_at).toLocaleString()}</td>
                  <td className={`${cellCls} text-sm text-gray-300`}>{row.username}</td>
                  <td className={cellCls}>
                    <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded-full border ${actionBadgeClass(row.action)}`}>
                      {row.action}
                    </span>
                  </td>
                  <td className={`${cellCls} text-sm text-gray-300 [overflow-wrap:anywhere] sm:min-w-32`}>{row.target}</td>
                  <td className={`${cellCls} text-sm text-gray-300 [overflow-wrap:anywhere] sm:min-w-56 sm:max-w-md`}>{row.detail}</td>
                  <td className={`${cellCls} text-xs text-gray-400 font-mono`}>{row.ip}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <button
            onClick={() => setPage(p => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-gray-800 text-gray-300 hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            Previous
          </button>
          <span className="text-sm text-gray-400">
            Page {page} of {totalPages}
          </span>
          <button
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-gray-800 text-gray-300 hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
