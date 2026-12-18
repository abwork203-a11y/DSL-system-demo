import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus,
  Eye,
  Calendar,
} from 'lucide-react';

import { reports, orders as ordersApi } from '../api/endpoints';
import { apiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useLiveOrderEvents } from '../context/SocketContext';

import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import LogoMark from '../components/LogoMark';
import MonthPicker from '../components/MonthPicker';
import { currentMonthValue, monthLabel } from '../utils/months';
import { StatSkeleton, TableSkeleton } from '../components/Skeleton';
import { formatDate } from '../utils/format';


function money(n) {
  return `PKR ${Number(n || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// Stat cards render the "PKR" prefix and the figure as two separately-styled
// pieces on one line (see .stat-value / .stat-currency) instead of one long
// string — the string form was wrapping mid-value on narrower cards, putting
// "PKR" on its own line and pushing the actual number down, which threw off
// vertical alignment against the plain-number cards next to it.
function moneyAmount(n) {
  return Number(n || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}


// Returns { value, direction }. `value` is null when there is no previous
// figure to compare against (a "0%" there would be misleading).
function formatChange(current, previous) {
  const currentValue = Number(current) || 0;
  const previousValue = Number(previous) || 0;

  if (!previousValue) {
    return { value: null, direction: 'flat' };
  }

  const rounded = Math.round(((currentValue - previousValue) / previousValue) * 1000) / 10;

  if (rounded > 0) return { value: `+${rounded}%`, direction: 'up' };
  if (rounded < 0) return { value: `${rounded}%`, direction: 'down' };
  return { value: '0%', direction: 'flat' };
}


function ChangeNote({ change, isCurrentMonth }) {
  if (change.value === null) {
    return <div className="stat-note">No earlier month to compare</div>;
  }

  return (
    <div className="stat-note">
      <span className={`stat-delta stat-delta-${change.direction}`}>{change.value}</span>{' '}
      {isCurrentMonth ? 'vs last month' : 'vs prior month'}
    </div>
  );
}


export default function DashboardPage() {
  const { user } = useAuth();
  const toast = useToast();

  const [summary, setSummary] = useState(null);
  const [recentOrders, setRecentOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState(currentMonthValue()); // 'YYYY-MM'
  const [pickerOpen, setPickerOpen] = useState(false);


  const load = useCallback(async () => {
    try {
      const [summaryRes, ordersRes] = await Promise.all([
        reports.dashboard(month),
        ordersApi.list({ pageSize: 8 }),
      ]);

      setSummary(summaryRes.data);
      setRecentOrders(ordersRes.data.data || []);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);


  // Runs on first load and every time the month changes (load is rebuilt when
  // `month` changes). The skeleton is shown only for this path, not for live
  // order events below, so the page doesn't flash on every incoming order.
  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);


  useLiveOrderEvents(() => {
    load();
  });


  const firstName = user?.name?.split(' ')[0] || 'there';

  const isCurrentMonth = month === currentMonthValue();
  const periodShort = monthLabel(month, true);


  const pendingCount =
    summary?.ordersByStatus?.find(
      (s) => s.order_status === 'pending'
    )?.count || 0;


  const currentCount =
    summary?.ordersByStatus?.find(
      (s) => s.order_status === 'current'
    )?.count || 0;


  const activeDistributors =
    summary?.distributorsByStatus?.find(
      (s) => s.status === 'active'
    )?.count || 0;


  const overdueAmount = summary?.overdue?.amount ?? 0;
  const overdueCount = summary?.overdue?.count ?? 0;

  const salesChange = formatChange(
    summary?.currentMonth?.totalSales,
    summary?.previousMonth?.totalSales
  );

  const ordersChange = formatChange(
    summary?.currentMonth?.orderCount,
    summary?.previousMonth?.orderCount
  );


  return (
    <div className="content dashboard-page">

      {/* =====================================================
          PAGE HEADER
      ====================================================== */}

      <div className="dashboard-header">

        <div>
          <h1>Dashboard</h1>
        </div>

        <div className="page-header-actions">

          <button
            type="button"
            className="btn btn-secondary dashboard-period-btn"
            onClick={() => setPickerOpen(true)}
            title="Choose month"
            aria-label={`Choose month (showing ${monthLabel(month)})`}
          >
            <Calendar size={17} strokeWidth={2} />
            {!isCurrentMonth && <span>{periodShort}</span>}
          </button>

          <Link
            to="/orders/new"
            className="btn dashboard-new-order"
          >
            <Plus size={17} strokeWidth={2} />
            New order
          </Link>

        </div>

      </div>


      {/* =====================================================
          KEY METRICS
      ====================================================== */}

      {loading ? (

        <>
          {/* Same structure as the real hero, so it wraps and resizes identically */}
          <div className="dashboard-hero dashboard-hero-loading" aria-busy="true">
            <div className="dashboard-hero-main">
              <div className="skeleton skeleton-text" style={{ width: 170, height: 14, flex: 'none' }} />
              <div className="skeleton" style={{ width: 'min(320px, 60vw)', height: 48, marginTop: 14 }} />
            </div>
            <div className="skeleton" style={{ width: 250, maxWidth: '100%', height: 42, borderRadius: 12 }} />
          </div>
          <StatSkeleton count={4} className="dashboard-stat-grid" note />
        </>

      ) : (

        <>
          {/* The number this page exists for: what distributors owe. */}
          <section className="dashboard-hero" aria-label="Outstanding receivables">

            <LogoMark size={260} className="dashboard-hero-mark" />

            <div className="dashboard-hero-main">
              <div className="dashboard-hero-label">Outstanding receivables</div>
              <div className="dashboard-hero-value">
                <span className="dashboard-hero-currency">PKR</span>
                <span>{moneyAmount(summary?.totalOutstanding)}</span>
              </div>
            </div>

            <div className="dashboard-hero-glass">
              <span>
                {activeDistributors} active {activeDistributors === 1 ? 'distributor' : 'distributors'}
              </span>
              <Link to="/ledger">
                Open ledger
              </Link>
            </div>

          </section>

          <div className="stat-grid dashboard-stat-grid">

            <div className="stat-card">
              <div className="stat-label">{isCurrentMonth ? 'Sales this month' : `Sales in ${periodShort}`}</div>
              <div className="stat-value">
                <span className="stat-currency">PKR</span>
                <span>{moneyAmount(summary?.currentMonth?.totalSales)}</span>
              </div>
              <ChangeNote change={salesChange} isCurrentMonth={isCurrentMonth} />
            </div>

            <div className="stat-card">
              <div className="stat-label">{isCurrentMonth ? 'Orders this month' : `Orders in ${periodShort}`}</div>
              <div className="stat-value">
                {summary?.currentMonth?.orderCount ?? 0}
              </div>
              <ChangeNote change={ordersChange} isCurrentMonth={isCurrentMonth} />
            </div>

            <div className="stat-card">
              <div className="stat-label">Pending orders</div>
              <div className="stat-value">
                {pendingCount}
              </div>
              <div className="stat-note">{currentCount} current</div>
            </div>

            <div className="stat-card">
              <div className="stat-label">Overdue</div>
              <div className="stat-value">
                <span className="stat-currency">PKR</span>
                <span className={overdueAmount > 0 ? 'is-overdue' : undefined}>{moneyAmount(overdueAmount)}</span>
              </div>
              <div className="stat-note">
                {overdueCount === 0 ? 'Nothing past due' : `${overdueCount} credit order${overdueCount === 1 ? '' : 's'} past due`}
              </div>
            </div>

          </div>
        </>

      )}


      {/* =====================================================
          RECENT ORDERS
      ====================================================== */}

      <div className="card dashboard-orders-card">

        <div className="dashboard-card-header">
          <h3>Recent orders</h3>

          <Link to="/orders" className="dashboard-card-action">
            View all
          </Link>
        </div>

        {loading ? (

          <TableSkeleton columns={5} rows={5} />

        ) : (
          <>
          <div className="table-wrap dashboard-orders-table-wrap">

            <table className="data-table dashboard-orders-table">

              <thead>
                <tr>
                  <th>Order</th>
                  <th>Distributor</th>
                  <th>Date</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>

              <tbody>

                {recentOrders.length === 0 ? (

                  <tr className="dashboard-empty-row">
                    <td colSpan={5}>

                      <div className="dashboard-empty">

                        <div className="dashboard-empty-icon">
                          <LogoMark size={48} />
                        </div>

                        <strong>No orders yet.</strong>

                        <span>
                          Orders you create will show up here.
                        </span>

                      </div>

                    </td>
                  </tr>

                ) : (

                  recentOrders.map((order) => (
                    <tr key={order.id}>

                      <td>
                        <Link
                          to={`/orders/${order.id}`}
                          className="dashboard-order-number"
                        >
                          {order.order_number}
                        </Link>
                      </td>

                      <td>
                        {order.distributor_name || '—'}
                      </td>

                      <td>
                        {formatDate(order.order_date)}
                      </td>

                      <td className="num">
                        {money(order.total)}
                      </td>

                      <td>
                        <StatusBadge value={order.order_status} />
                      </td>

                    </tr>
                  ))

                )}

              </tbody>

            </table>

          </div>

          {/* Mobile-only card list — same data as the table above, laid out
              to match a compact, glanceable card instead of a cramped
              horizontally-scrolled table row. */}
          <div className="dashboard-orders-cards">
            {recentOrders.length === 0 ? (
              <div className="dashboard-empty">
                <div className="dashboard-empty-icon">
                  <LogoMark size={48} />
                </div>
                <strong>No orders yet.</strong>
                <span>Orders you create will show up here.</span>
              </div>
            ) : (
              recentOrders.map((order) => (
                <div key={order.id} className="pill-card" data-status={order.order_status}>
                  <div className="pill-card-left">
                    <div className="pill-card-name">
                      <Link to={`/orders/${order.id}`} className="dashboard-order-number">
                        {order.order_number}
                      </Link>
                    </div>
                    <div className="pill-card-sub">{order.distributor_name || '—'}</div>
                    <div className="pill-card-meta">{formatDate(order.order_date)}</div>
                  </div>
                  <div className="pill-card-divider" />
                  <div className="pill-card-rows">
                    <div className="pill-card-actions-top">
                      <Link to={`/orders/${order.id}`} className="btn-ghost" title="View order" aria-label="View order"><Eye size={15} /></Link>
                    </div>
                    <div className="pill-card-row">
                      <span className="pill-card-row-label">Status</span>
                      <span
                        className="pill-card-row-value pill-card-row-status"
                        data-status={order.order_status}
                        style={{ textTransform: 'capitalize' }}
                      >
                        {order.order_status}
                      </span>
                    </div>
                    <div className="pill-card-row">
                      <span className="pill-card-row-label">Total</span>
                      <span className="pill-card-row-value">{money(order.total)}</span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
          </>

        )}

      </div>


      {pickerOpen && (
        <Modal title="Select month" onClose={() => setPickerOpen(false)}>
          <MonthPicker value={month} onChange={setMonth} />
          <p className="period-note" style={{ margin: '14px 0 16px' }}>
            Sales and order counts follow the selected month. Receivables, distributors and order status always show current figures.
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => setPickerOpen(false)}
            style={{ width: '100%', justifyContent: 'center' }}
          >
            Done
          </button>
        </Modal>
      )}

    </div>
  );
}