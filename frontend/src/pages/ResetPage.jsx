import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { resetApi } from '../api/endpoints';
import { apiErrorMessage } from '../api/client';
import { useToast } from '../context/ToastContext';
import Modal from '../components/Modal';
import PasswordInput from '../components/PasswordInput';

// Admin-only page to wipe the demo data. The server enforces everything (admin role,
// ALLOW_DATA_RESET, the phrase and the password); this page only collects the answers.

const OPTIONS = [
  {
    mode: 'transactions',
    title: 'Reset transactions',
    button: 'Reset transactions',
    danger: false,
    deletes: 'All orders and order items, the whole ledger, all requests and approved special prices, and saved order drafts.',
    zeroes: 'Every distributor balance and every manufacturer balance goes back to zero. Order numbers start again at ORD-000001.',
    keeps: 'Distributors, products, manufacturers, sales rep accounts, zones, credit settings and the audit log.',
  },
  {
    mode: 'full',
    title: 'Delete all data',
    button: 'Delete all data',
    danger: true,
    deletes: 'Everything above, plus all distributors, products, manufacturers and every sales rep account.',
    zeroes: 'All balances, counters and order numbers start again from zero.',
    keeps: 'Admin accounts, zones, credit settings, the audit log (a reset entry is added) and the backup history.',
  },
];

export default function ResetPage() {
  const toast = useToast();
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(null); // the option being confirmed
  const [phrase, setPhrase] = useState('');
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await resetApi.status();
      setInfo(res.data);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { load(); }, [load]);

  const open = (option) => {
    setActive(option);
    setPhrase('');
    setPassword('');
  };

  const close = () => {
    if (!working) setActive(null);
  };

  const expected = active ? info?.phrases?.[active.mode] : '';
  const ready = !!active && phrase === expected && password.length > 0 && !working;

  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setWorking(true);
    try {
      await resetApi.run({ mode: active.mode, confirm: phrase, password });
      toast.success(active.mode === 'full' ? 'All data deleted.' : 'Transactions reset.');
      setActive(null);
      setPhrase('');
      setPassword('');
      await load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setWorking(false);
    }
  };

  const counts = info?.counts;

  return (
    <div className="content" style={{ maxWidth: 860 }}>
      <div className="page-header">
        <div>
          <h1>Reset data</h1>
        </div>
      </div>

      {!loading && info && !info.enabled && (
        <div className="request-warning">
          <span>
            Resetting is turned off on this server. To allow it, set <code>ALLOW_DATA_RESET=true</code> in
            Render's environment variables. The server restarts, and you can switch it off the same way.
          </span>
        </div>
      )}

      {counts && (
        <p style={{ color: 'var(--ink-muted)', margin: '0 0 16px' }}>
          Right now: {counts.orders} orders, {counts.ledger_entries} ledger entries, {counts.requests} requests,
          {' '}{counts.distributors} distributors, {counts.products} products, {counts.manufacturers} manufacturers
          and {counts.sales_reps} sales rep accounts.
        </p>
      )}

      {OPTIONS.map((o) => (
        <div className="card" key={o.mode}>
          <h2 style={{ marginBottom: 10 }}>{o.title}</h2>
          <p style={{ margin: '0 0 8px' }}><strong>Deletes.</strong> {o.deletes}</p>
          <p style={{ margin: '0 0 8px' }}><strong>Resets.</strong> {o.zeroes}</p>
          <p style={{ margin: '0 0 16px' }}><strong>Keeps.</strong> {o.keeps}</p>
          <button
            type="button"
            className={o.danger ? 'btn btn-danger' : 'btn btn-secondary'}
            disabled={!info?.enabled}
            onClick={() => open(o)}
          >
            {o.button}
          </button>
        </div>
      ))}

      {active && (
        <Modal title={active.title} onClose={close} width={480}>
          <form onSubmit={submit}>
            <p style={{ margin: '0 0 12px' }}>
              This cannot be undone. <Link to="/backup" className="link-btn">Download a backup first</Link> if
              you might need this data again.
            </p>
            <div className="field">
              <label htmlFor="reset-phrase">Type <strong>{expected}</strong> to confirm</label>
              <input
                id="reset-phrase"
                autoComplete="off"
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="reset-password">Your password</label>
              <PasswordInput
                id="reset-password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" disabled={working} onClick={close}>Cancel</button>
              <button type="submit" className={active.danger ? 'btn btn-danger' : 'btn'} disabled={!ready}>
                {working ? 'Working…' : active.button}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
