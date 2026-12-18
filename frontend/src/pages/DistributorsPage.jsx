import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Pencil, Trash2, Eye, Ban, RotateCcw, Settings } from 'lucide-react';
import { distributors as distributorsApi, zonesApi, settingsApi } from '../api/endpoints';
import { apiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useConfirm } from '../context/ConfirmContext';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import FilterToolbar from '../components/FilterToolbar';
import { TableSkeleton } from '../components/Skeleton';
import { scrollToTop } from '../utils/scrollToTop';

const EMPTY_FORM = { name: '', contact_name: '', contact_phone: '', contact_email: '', zone_id: '', region: '', city: '', area: '', address: '', credit_limit: '', credit_days: '' };

// "500,000.00 limit, 15 days", or "No limit" / "No due date" when none applies.
function creditText(d) {
  const limit = d.effective_credit_limit;
  const days = d.effective_credit_days;
  const parts = [
    limit === null || limit === undefined ? 'No limit' : `${money(limit)} limit`,
    days === null || days === undefined ? 'no due date' : `${days} day${Number(days) === 1 ? '' : 's'}`,
  ];
  return parts.join(', ');
}

function money(n) {
  return Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function DistributorsPage() {
  const { isAdmin, user } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [zones, setZones] = useState([]);
  const [creditDefaults, setCreditDefaults] = useState({ default_credit_limit: null, default_credit_days: null });
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const [defaultsForm, setDefaultsForm] = useState({ default_credit_limit: '', default_credit_days: '' });

  useEffect(() => {
    zonesApi.list().then((res) => setZones(res.data)).catch(() => {});
    settingsApi.getCredit().then((res) => setCreditDefaults(res.data)).catch(() => {});
  }, []);

  // Look up a distributor's zone name from its zone_id. Returns '' (not a dash)
  // so .filter(Boolean) below drops it cleanly when there is no zone.
  const zoneName = (d) => zones.find((z) => z.id === d.zone_id)?.name || '';

  // The zones API already returns only a rep's own zones. If the signed-in
  // user also carries a zone list, filter by it as a second check.
  const assignedZoneIds = new Set((user?.zones || []).map((z) => z.id));
  const selectableZones = isAdmin || !Array.isArray(user?.zones)
    ? zones
    : zones.filter((z) => assignedZoneIds.has(z.id));
  const noZoneAvailable = !isAdmin && selectableZones.length === 0;

  const load = useCallback(async () => {
    try {
      const res = await distributorsApi.list({ search: search || undefined, status: status || undefined, page, pageSize: 25 });
      setRows(res.data.data);
      setPagination(res.data.pagination);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, status, page]);

  useEffect(() => { load(); }, [load]);

  const updateFilter = (setter) => (value) => { setter(value); setPage(1); };

  // Used by the pagination buttons: switch page, then jump back to the top of the list.
  const changePage = (nextPage) => { setPage(nextPage); scrollToTop(); };

  // Badge count + reset for the mobile "Filters" panel (search is not a filter)
  const activeFilterCount = status ? 1 : 0;
  const resetFilters = () => { setStatus(''); setPage(1); };

  // Reps only see distributors in their assigned zones, so an empty list can
  // simply mean "no zone assigned yet" rather than "nothing exists".
  const emptyMessage = !isAdmin && !search && !status
    ? 'No distributors to show. You only see distributors in your assigned zones. Ask an admin to assign you a zone.'
    : 'No distributors found.';

  // A rep with exactly one zone gets it pre-selected.
  const openNew = () => {
    const onlyZone = !isAdmin && selectableZones.length === 1 ? selectableZones[0].id : '';
    setForm({ ...EMPTY_FORM, zone_id: onlyZone });
    setEditing({});
  };
  const openEdit = (d) => {
    setForm({ ...EMPTY_FORM, ...d, zone_id: d.zone_id ?? '', credit_limit: d.credit_limit ?? '', credit_days: d.credit_days ?? '' });
    setEditing(d);
  };

  const openDefaults = () => {
    setDefaultsForm({
      default_credit_limit: creditDefaults.default_credit_limit ?? '',
      default_credit_days: creditDefaults.default_credit_days ?? '',
    });
    setDefaultsOpen(true);
  };

  const saveDefaults = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await settingsApi.updateCredit(defaultsForm);
      setCreditDefaults(res.data);
      toast.success('Credit defaults saved.');
      setDefaultsOpen(false);
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!isAdmin && !selectableZones.some((z) => z.id === Number(form.zone_id))) {
      toast.error('Choose one of your assigned zones.');
      return;
    }
    setSaving(true);
    // The backend wants zone_id as a number, or left out entirely.
    // An empty dropdown gives '' so we drop the key. The old text "zone" is no longer used.
    const payload = { ...form };
    delete payload.zone;
    // Derived fields from the list, not part of the record
    delete payload.effective_credit_limit;
    delete payload.effective_credit_days;
    delete payload.overdue_amount;
    delete payload.overdue_since;
    // Credit terms are the admin's to set. Blank means "use the default".
    if (!isAdmin) {
      delete payload.credit_limit;
      delete payload.credit_days;
    }
    if (payload.zone_id === '' || payload.zone_id == null) {
      // Editing: send null so an existing zone can be cleared. Creating: just omit it.
      if (editing?.id) payload.zone_id = null;
      else delete payload.zone_id;
    } else payload.zone_id = Number(payload.zone_id);
    try {
      if (editing?.id) {
        await distributorsApi.update(editing.id, payload);
        toast.success('Distributor updated.');
      } else {
        await distributorsApi.create(payload);
        toast.success('Distributor added.');
      }
      setEditing(null);
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (d) => {
    const newStatus = d.status === 'active' ? 'inactive' : 'active';
    // Optimistic: flip this one row in local state immediately rather than
    // waiting for a round-trip + full reload — a status toggle has no other
    // derived fields to reconcile, so a simple rollback on failure is safe.
    setRows((current) => current.map((row) => (row.id === d.id ? { ...row, status: newStatus } : row)));

    try {
      await distributorsApi.update(d.id, { status: newStatus });
      toast.success(newStatus === 'inactive' ? 'Marked inactive.' : 'Reactivated.');
    } catch (err) {
      setRows((current) => current.map((row) => (row.id === d.id ? { ...row, status: d.status } : row))); // roll back
      toast.error(apiErrorMessage(err));
    }
  };

  const handleDelete = async (d) => {
    if (!await confirm({
      title: 'Delete Distributor?',
      message: `Are you sure you want to delete "${d.name}"? This action cannot be undone and will remove all related data.`,
      confirmLabel: 'Delete',
      danger: true,
    })) return;
    try {
      await distributorsApi.remove(d.id);
      toast.success('Distributor deleted.');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Distributors</h1>
          <p>{pagination?.total ?? '…'} total</p>
        </div>
        <div className="page-header-actions">
          {isAdmin && (
            <button className="btn btn-secondary" onClick={openDefaults}>
              <Settings size={16} /> Credit defaults
            </button>
          )}
          <button className="btn" onClick={openNew}><Plus size={16} /> Add distributor</button>
        </div>
      </div>

      <FilterToolbar
        activeCount={activeFilterCount}
        onReset={resetFilters}
        search={
          <div className="toolbar-group toolbar-search">
            <input id="distributors-search" type="text" aria-label="Search distributors" placeholder="Search distributors…" value={search} onChange={(e) => updateFilter(setSearch)(e.target.value)} />
          </div>
        }
      >
        <div className="toolbar-group">
          <select id="distributors-status" aria-label="Status" value={status} onChange={(e) => updateFilter(setStatus)(e.target.value)}>
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
      </FilterToolbar>

      <div className="card">
        {loading ? (
          <TableSkeleton columns={6} rows={6} />
        ) : (
          <>
          <div className="list-cards">
            {rows.map((d) => (
              <div key={d.id} className="pill-card" data-status={d.status}>
                <div className="pill-card-left">
                  <div className="pill-card-name">{d.name}</div>
                  <div className="pill-card-sub">{[zoneName(d), d.city].filter(Boolean).join(', ') || '—'}</div>
                  {(d.contact_name || d.contact_phone) && (
                    <div className="pill-card-meta">
                      {d.contact_name || '—'}{d.contact_phone ? `, ${d.contact_phone}` : ''}
                    </div>
                  )}
                </div>
                <div className="pill-card-divider" />
                <div className="pill-card-rows">
                  <div className="pill-card-actions-top">
                    <label className="switch" title={d.status === 'active' ? 'Mark inactive' : 'Reactivate'}>
                      <input type="checkbox" checked={d.status === 'active'} onChange={() => toggleStatus(d)} />
                      <span className="switch-track" />
                    </label>
                    <Link to={`/ledger?distributor_id=${d.id}`} className="btn-ghost" title="View ledger" aria-label="View ledger"><Eye size={15} /></Link>
                    <button className="btn-ghost" onClick={() => openEdit(d)} title="Edit" aria-label="Edit"><Pencil size={15} /></button>
                    {isAdmin && <button className="btn-ghost" onClick={() => handleDelete(d)} title="Delete" aria-label="Delete"><Trash2 size={15} /></button>}
                  </div>
                  <div className="pill-card-row">
                    <span className="pill-card-row-label">Status</span>
                    <span className="pill-card-row-value pill-card-row-status" data-status={d.status}>
                      {d.status === 'active' ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  <div className="pill-card-row">
                    <span className="pill-card-row-label">Balance</span>
                    <span className="pill-card-row-value">{money(d.balance)}</span>
                  </div>
                  <div className="pill-card-row">
                    <span className="pill-card-row-label">Credit</span>
                    <span className="pill-card-row-value">{creditText(d)}</span>
                  </div>
                  {Number(d.overdue_amount) > 0 && (
                    <div className="pill-card-row">
                      <span className="pill-card-row-label">Overdue</span>
                      <span className="pill-card-row-value">{money(d.overdue_amount)}</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {rows.length === 0 && <div className="empty-state">{emptyMessage}</div>}
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Zone / City</th>
                  <th>Contact</th>
                  <th className="num">Balance</th>
                  <th>Credit</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id} data-status={d.status} onClick={() => openEdit(d)} style={{ cursor: 'pointer' }}>
                    <td data-label="Name"><strong>{d.name}</strong></td>
                    <td data-label="Zone / City">{[zoneName(d), d.city].filter(Boolean).join(', ') || '—'}</td>
                    <td data-label="Contact">{d.contact_name || '—'}{d.contact_phone ? `, ${d.contact_phone}` : ''}</td>
                    <td className="num" data-label="Balance">{money(d.balance)}</td>
                    <td data-label="Credit">
                      {creditText(d)}
                      {Number(d.overdue_amount) > 0 && <> <span className="badge badge-red">Overdue</span></>}
                    </td>
                    <td data-label="Status"><StatusBadge value={d.status} /></td>
                    <td className="table-actions" onClick={(e) => e.stopPropagation()}>
                      <Link to={`/ledger?distributor_id=${d.id}`} className="btn-ghost" title="View ledger" aria-label="View ledger"><Eye size={15} /></Link>
                      <button className="btn-ghost" onClick={() => openEdit(d)} title="Edit" aria-label="Edit"><Pencil size={15} /></button>
                      <button className="btn-ghost" onClick={() => toggleStatus(d)} title={d.status === 'active' ? 'Mark inactive' : 'Reactivate'} aria-label={d.status === 'active' ? 'Mark inactive' : 'Reactivate'}>
                        {d.status === 'active' ? <Ban size={15} /> : <RotateCcw size={15} />}
                      </button>
                      {isAdmin && <button className="btn-ghost" onClick={() => handleDelete(d)} title="Delete" aria-label="Delete"><Trash2 size={15} /></button>}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={7}><div className="empty-state">{emptyMessage}</div></td></tr>
                )}
              </tbody>
            </table>
          </div>
          </>
        )}

        <Pagination pagination={pagination} onPageChange={changePage} />
      </div>

      {editing !== null && (
        <Modal title={editing.id ? 'Edit distributor' : 'Add distributor'} onClose={() => setEditing(null)}>
          <form onSubmit={handleSave}>
            <div className="field">
              <label>Name</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div className="field-row">
              <div className="field">
                <label>Contact name</label>
                <input value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} />
              </div>
              <div className="field">
                <label>Contact phone</label>
                <input value={form.contact_phone} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} />
              </div>
            </div>
            <div className="field">
              <label>Contact email</label>
              <input type="email" value={form.contact_email} onChange={(e) => setForm({ ...form, contact_email: e.target.value })} />
            </div>
            <div className="field">
              <label>Address</label>
              <textarea rows={3} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
            <div className="field-row">
              <div className="field">
                <label>Zone</label>
                <select
                  value={form.zone_id ?? ''}
                  onChange={(e) => setForm({ ...form, zone_id: e.target.value })}
                  required={!isAdmin}
                  disabled={noZoneAvailable}
                >
                  {isAdmin ? <option value="">No zone</option> : <option value="" disabled>Select a zone</option>}
                  {selectableZones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
                </select>
                {noZoneAvailable && (
                  <p style={{ color: 'var(--ink-muted)', fontSize: 12.5, marginTop: 6 }}>
                    You have no zone assigned. Ask an admin to assign one before adding distributors.
                  </p>
                )}
              </div>
              <div className="field">
                <label>Region</label>
                <input value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} />
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <label>City</label>
                <input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              </div>
              <div className="field">
                <label>Area</label>
                <input value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} />
              </div>
            </div>
            {isAdmin ? (
              <div className="field-row">
                <div className="field">
                  <label>Credit limit</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder={creditDefaults.default_credit_limit !== null ? `Default: ${money(creditDefaults.default_credit_limit)}` : 'Default: no limit'}
                    value={form.credit_limit ?? ''}
                    onChange={(e) => setForm({ ...form, credit_limit: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Credit days</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    placeholder={creditDefaults.default_credit_days !== null ? `Default: ${creditDefaults.default_credit_days}` : 'Default: none'}
                    value={form.credit_days ?? ''}
                    onChange={(e) => setForm({ ...form, credit_days: e.target.value })}
                  />
                </div>
              </div>
            ) : (
              editing?.id && (
                <p style={{ color: 'var(--ink-muted)', fontSize: 13, margin: '0 0 14px' }}>
                  Credit: {creditText(editing)}. An admin sets credit terms.
                </p>
              )
            )}
            {isAdmin && (
              <p style={{ color: 'var(--ink-muted)', fontSize: 12.5, margin: '-6px 0 14px' }}>
                Leave a credit field blank to use the default.
              </p>
            )}
            <button className="btn" type="submit" disabled={saving || noZoneAvailable} style={{ width: '100%', justifyContent: 'center' }}>
              {saving ? 'Saving…' : 'Save distributor'}
            </button>
          </form>
        </Modal>
      )}

      {defaultsOpen && (
        <Modal title="Credit defaults" onClose={() => !saving && setDefaultsOpen(false)} width={460}>
          <form onSubmit={saveDefaults}>
            <p style={{ color: 'var(--ink-muted)', fontSize: 13.5, margin: '0 0 14px' }}>
              These apply to every distributor that has no credit limit or credit days of its own.
              Leave a field blank for no limit or no due date.
            </p>
            <div className="field">
              <label htmlFor="def-limit">Default credit limit</label>
              <input
                id="def-limit"
                type="number"
                min="0"
                step="0.01"
                value={defaultsForm.default_credit_limit}
                onChange={(e) => setDefaultsForm({ ...defaultsForm, default_credit_limit: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="def-days">Default credit days</label>
              <input
                id="def-days"
                type="number"
                min="1"
                step="1"
                value={defaultsForm.default_credit_days}
                onChange={(e) => setDefaultsForm({ ...defaultsForm, default_credit_days: e.target.value })}
              />
            </div>
            <button className="btn" type="submit" disabled={saving} style={{ width: '100%', justifyContent: 'center' }}>
              {saving ? 'Saving…' : 'Save defaults'}
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
