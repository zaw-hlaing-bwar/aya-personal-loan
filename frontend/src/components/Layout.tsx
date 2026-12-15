import { FormEvent, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Building2, ChartColumn, ClipboardCheck, CreditCard, Database, FilePlus2, Files, FlaskConical, GitPullRequest, Inbox,
  LayoutDashboard, LogOut, LucideIcon, Menu, Moon, Plus, RefreshCcw, ScrollText, Search, ShieldAlert,
  SlidersHorizontal, Sun, Users, Workflow,
} from 'lucide-react';
import logo from '../assets/aya-logo.png';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { label } from '../lib/format';
import { LangSwitch, useT } from '../lib/i18n';
import { useTheme } from '../lib/theme';
import { useAsync } from '../lib/useAsync';

export const APPROVER_ROLES = ['BRANCH_MANAGER', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE'];
const CONFIG_ROLES = ['RISK_ADMIN', 'CREDIT_HEAD', 'ADMIN', 'CREDIT_MANAGER', 'CREDIT_ANALYST'];
export const REVIEW_ROLES = ['CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE', 'RISK_ADMIN', 'ADMIN'];

interface Item { to: string; text: string; icon: LucideIcon; roles?: string[]; count?: number }

export function Layout() {
  const { user, logout, hasRole } = useAuth();
  const t = useT();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const approver = hasRole(...APPROVER_ROLES);
  // Re-counted on every page change, so the badge drops after a decision.
  const queue = useAsync(
    () => (approver ? api.get<{ total: number }>('/applications?scope=queue&pageSize=1') : Promise.resolve({ total: 0 })),
    [approver, pathname],
  );
  useEffect(() => setOpen(false), [pathname]);

  const groups: { text: string; items: Item[] }[] = [
    {
      text: 'Origination',
      items: [
        { to: '/', text: 'Dashboard', icon: LayoutDashboard },
        { to: '/pre-assessment', text: 'Pre-assessment', icon: ClipboardCheck, roles: ['BRANCH_OFFICER', 'BRANCH_MANAGER'] },
        { to: '/applications/new', text: 'New application', icon: FilePlus2, roles: ['BRANCH_OFFICER'] },
        { to: '/applications', text: 'Applications', icon: Files },
        { to: '/queue', text: 'My approval queue', icon: Inbox, roles: APPROVER_ROLES, count: queue.data?.total },
      ],
    },
    {
      text: 'Portfolio',
      items: [
        { to: '/limits', text: 'Credit limits', icon: CreditCard },
        { to: '/reviews', text: 'Limit reviews', icon: RefreshCcw, roles: REVIEW_ROLES },
        { to: '/reports', text: 'Reports', icon: ChartColumn },
      ],
    },
    {
      text: 'Configuration',
      items: [
        { to: '/config/product', text: 'Product & policy', icon: SlidersHorizontal, roles: CONFIG_ROLES },
        { to: '/config/workflows', text: 'Approval chains', icon: Workflow, roles: CONFIG_ROLES },
        { to: '/config/employers', text: 'Employers', icon: Building2, roles: CONFIG_ROLES },
        { to: '/config/negative-list', text: 'Negative list', icon: ShieldAlert, roles: CONFIG_ROLES },
        { to: '/config/eligibility-tests', text: 'Eligibility tests', icon: FlaskConical, roles: CONFIG_ROLES },
        { to: '/config/change-requests', text: 'Change requests', icon: GitPullRequest, roles: ['RISK_ADMIN', 'CREDIT_HEAD', 'ADMIN'] },
      ],
    },
    {
      text: 'Administration',
      items: [
        { to: '/admin/users', text: 'Users', icon: Users, roles: ['ADMIN'] },
        { to: '/admin/audit', text: 'Audit log', icon: ScrollText, roles: ['ADMIN', 'CREDIT_HEAD', 'RISK_ADMIN'] },
      ],
    },
    { text: 'Reference', items: [{ to: '/core-banking', text: 'Core banking (dummy)', icon: Database }] },
  ];

  const search = (e: FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return;
    nav(`/applications?q=${encodeURIComponent(q.trim())}`);
    setQ('');
  };
  const initials = (user?.fullName ?? '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className={`shell${open ? ' nav-open' : ''}`}>
      <nav className="nav" aria-label={t('Main menu')}>
        <div className="brand">
          <span className="brand-mark"><img src={logo} alt="AYA Bank" /></span>
          <div>
            <b>{t('Personal Loan LOS')}</b>
            <small>{t('Pre-approved limits')}</small>
          </div>
        </div>
        <div className="nav-items">
          {groups.map((g) => {
            const items = g.items.filter((i) => !i.roles || hasRole(...i.roles));
            if (!items.length) return null;
            return (
              <div key={g.text}>
                <div className="section">{t(g.text)}</div>
                {items.map(({ to, text, icon: Icon, count }) => (
                  <NavLink key={to} to={to} end={to === '/' || to === '/applications'} className={({ isActive }) => `item${isActive ? ' active' : ''}`}>
                    <Icon aria-hidden />
                    <span>{t(text)}</span>
                    {!!count && <span className="count">{count}</span>}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </div>
        <div className="who">
          <div className="who-row">
            <span className="avatar" aria-hidden>{initials}</span>
            <div>
              <div className="who-name">{user?.fullName}</div>
              <div className="who-role">{user?.roles.map((r) => t(label(r))).join(', ')} · {user?.branchCode}</div>
            </div>
          </div>
          <div className="who-tools">
            <LangSwitch />
            <button
              type="button" className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={theme === 'dark' ? t('Switch to light theme') : t('Switch to dark theme')}
              title={theme === 'dark' ? t('Switch to light theme') : t('Switch to dark theme')}
            >
              {theme === 'dark' ? <Sun aria-hidden /> : <Moon aria-hidden />}
            </button>
            <button type="button" className="icon-btn" onClick={logout} aria-label={t('Sign out')} title={t('Sign out')}>
              <LogOut aria-hidden />
            </button>
          </div>
        </div>
      </nav>
      <button type="button" className="nav-scrim" aria-label={t('Close menu')} onClick={() => setOpen(false)} />
      <div className="body">
        <header className="topbar">
          <button type="button" className="icon-btn menu-btn" aria-label={t('Main menu')} onClick={() => setOpen(true)}>
            <Menu aria-hidden />
          </button>
          <form className="search" role="search" onSubmit={search}>
            <Search aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search number, name or NRC')} aria-label={t('Search number, name or NRC')} />
          </form>
          <span className="spacer" />
          {hasRole('BRANCH_OFFICER') && pathname !== '/applications/new' && (
            <Link to="/applications/new" className="btn primary btn-icon"><Plus aria-hidden />{t('New application')}</Link>
          )}
        </header>
        <main className="main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
