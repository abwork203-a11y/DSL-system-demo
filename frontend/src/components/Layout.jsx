import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  FileText,
  Factory,
  Package,
  Building2,
  BookOpen,
  BarChart3,
  Users,
  LogOut,
  CloudUpload,
  Menu,
  Settings,
  ClipboardCheck,
  RotateCcw,
} from 'lucide-react';

import { useAuth } from '../context/AuthContext';
import { zonesApi } from '../api/endpoints';
import Footer from './Footer';
import BackupReminder from './BackupReminder';
import LogoMark from './LogoMark';
import useRequestsBadge from '../hooks/useRequestsBadge';
import { APP_NAME } from '../config';

// Grouped so 11 flat links read as four short lists. A group disappears
// when none of its items are visible to the current role (e.g. sales reps
// never see Catalog or Admin).
const NAV_GROUPS = [
  {
    label: null,
    items: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true }],
  },
  {
    label: 'Sales',
    items: [
      { to: '/orders', label: 'Orders', icon: FileText },
      { to: '/requests', label: 'Requests', icon: ClipboardCheck },
      { to: '/distributors', label: 'Distributors', icon: Building2 },
    ],
  },
  {
    label: 'Catalog',
    items: [
      { to: '/products', label: 'Products', icon: Package, adminOnly: true },
      { to: '/manufacturers', label: 'Manufacturers', icon: Factory, adminOnly: true },
    ],
  },
  {
    label: 'Finance',
    items: [
      { to: '/ledger', label: 'Ledger', icon: BookOpen },
      { to: '/reports', label: 'Reports', icon: BarChart3, adminOnly: true },
    ],
  },
  {
    label: 'Admin',
    items: [
      { to: '/users', label: 'Sales reps', icon: Users, adminOnly: true },
      { to: '/backup', label: 'Backup', icon: CloudUpload, adminOnly: true },
      { to: '/reset', label: 'Reset data', icon: RotateCcw, adminOnly: true },
    ],
  },
];

export default function Layout() {
  const { user, logout, isAdmin } = useAuth();
  const navigate = useNavigate();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const requestsBadge = useRequestsBadge();
  const roleLabel = user?.role === 'admin' ? 'Admin' : 'Sales rep';

  // Live date and time
  const [currentDateTime, setCurrentDateTime] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentDateTime(new Date());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // Zones come back on the signed-in user as [{ id, name }]. Only reps are
  // limited by zone; admins see everything, so they get no zone line.
  // If the signed-in user has no zone list, ask the zones API, which returns
  // only a rep's own zones.
  const [repZones, setRepZones] = useState(null);
  const userHasZones = Array.isArray(user?.zones);

  useEffect(() => {
    if (!user || isAdmin || userHasZones) return;
    zonesApi.list().then((res) => setRepZones(res.data.map((z) => z.name))).catch(() => {});
  }, [user, isAdmin, userHasZones]);

  const zoneNames = userHasZones ? user.zones.map((z) => z.name) : repZones;

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const closeSidebar = () => {
    setSidebarOpen(false);
  };

  return (
    <div className="app-shell">

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div
          className="sidebar-scrim"
          onClick={closeSidebar}
        />
      )}

      {/* Sidebar */}
      <aside className={`sidebar${sidebarOpen ? ' sidebar-open' : ''}`}>

        <Link to="/" className="sidebar-brand" onClick={closeSidebar}>
          <LogoMark size={30} />
          <span className="sidebar-brand-name">
            {APP_NAME}
            <span className="sidebar-brand-dot">.</span>
          </span>
        </Link>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => {
            const items = group.items.filter((item) => !item.adminOnly || isAdmin);
            if (items.length === 0) return null;

            return (
              <div className="sidebar-group" key={group.label || 'main'}>
                {group.label && <div className="sidebar-group-label">{group.label}</div>}

                {items.map(({ to, label, icon: Icon, end }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    onClick={closeSidebar}
                    className={({ isActive }) =>
                      `sidebar-link${isActive ? ' active' : ''}`
                    }
                  >
                    <span className="sidebar-icon">
                      <Icon size={16} strokeWidth={2} />
                    </span>
                    {label}
                    {to === '/requests' && requestsBadge > 0 && (
                      <span className="nav-badge" title={`${requestsBadge} new`}>
                        {requestsBadge > 9 ? '9+' : requestsBadge}
                        <span className="sr-only"> new</span>
                      </span>
                    )}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <strong>{user?.name}</strong>
            {roleLabel}
            {!isAdmin && zoneNames && (
              <span className="sidebar-user-zones">
                {zoneNames.length === 0
                  ? 'No zone assigned'
                  : `${zoneNames.length === 1 ? 'Zone' : 'Zones'}: ${zoneNames.join(', ')}`}
              </span>
            )}
          </div>

          <NavLink
            to="/account"
            onClick={closeSidebar}
            className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
          >
            <span className="sidebar-icon">
              <Settings size={16} strokeWidth={2} />
            </span>
            Account settings
          </NavLink>

          <button className="sidebar-link sidebar-logout" onClick={handleLogout}>
            <span className="sidebar-icon">
              <LogOut size={16} strokeWidth={2} />
            </span>
            Log out
          </button>
        </div>

      </aside>

      {/* Main area */}
      <div className="main-area">

        {/* Global topbar */}
        <header className="topbar">
          <button
            className={`hamburger-btn${sidebarOpen ? ' is-hidden' : ''}`}
            onClick={() => setSidebarOpen(!sidebarOpen)}
            aria-label="Toggle menu"
          >
            <Menu size={22} strokeWidth={2} />
            {requestsBadge > 0 && <span className="hamburger-dot" aria-hidden="true" />}
          </button>

          <div className="topbar-date-time">

            <span className="topbar-date">
              {currentDateTime.toLocaleDateString(undefined, {
                weekday: 'long',
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </span>

            <span className="topbar-divider">•</span>

            <span className="topbar-time">
              {currentDateTime.toLocaleTimeString([], {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </span>

          </div>
        </header>

        {/* Month-end backup reminder — admin-only, matches who can reach /backup */}
        {isAdmin && <BackupReminder />}

        {/* Current page */}
        <Outlet />

        {/* Footer */}
        <Footer />

      </div>

    </div>
  );
}