import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { label } from '../lib/format';

const APPROVER_ROLES = ['BRANCH_MANAGER', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE'];

export function Layout() {
  const { user, logout, hasRole } = useAuth();
  const link = (to: string, text: string) => (
    <NavLink to={to} end={to === '/'}>
      {text}
    </NavLink>
  );
  return (
    <div className="shell">
      <nav className="nav">
        <div className="brand">
          Personal Loan LOS
          <small>Pre-approved limits</small>
        </div>
        <div className="section">Origination</div>
        {link('/', 'Dashboard')}
        {hasRole('BRANCH_OFFICER') && link('/applications/new', 'New application')}
        {link('/applications', 'Applications')}
        {hasRole(...APPROVER_ROLES) && link('/queue', 'My approval queue')}
        <div className="section">Portfolio</div>
        {link('/limits', 'Credit limits')}
        {hasRole('CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE', 'RISK_ADMIN', 'ADMIN') && link('/reviews', 'Limit reviews')}
        {link('/reports', 'Reports')}
        {hasRole('RISK_ADMIN', 'CREDIT_HEAD', 'ADMIN', 'CREDIT_MANAGER', 'CREDIT_ANALYST') && (
          <>
            <div className="section">Configuration</div>
            {link('/config/product', 'Product & policy')}
            {link('/config/employers', 'Employers')}
            {link('/config/negative-list', 'Negative list')}
            {hasRole('RISK_ADMIN', 'CREDIT_HEAD', 'ADMIN') && link('/config/change-requests', 'Change requests')}
          </>
        )}
        {hasRole('ADMIN', 'CREDIT_HEAD', 'RISK_ADMIN') && (
          <>
            <div className="section">Administration</div>
            {hasRole('ADMIN') && link('/admin/users', 'Users')}
            {link('/admin/audit', 'Audit log')}
          </>
        )}
        <div className="section">Reference</div>
        {link('/core-banking', 'Core banking (dummy)')}
        <div className="who">
          <b>{user?.fullName}</b>
          {user?.roles.map(label).join(', ')} · {user?.branchCode}
          <div style={{ marginTop: 8 }}>
            <button className="small" onClick={logout}>Sign out</button>
          </div>
        </div>
      </nav>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
