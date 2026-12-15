import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { label } from '../lib/format';
import { LangSwitch, useT } from '../lib/i18n';

const APPROVER_ROLES = ['BRANCH_MANAGER', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE'];

export function Layout() {
  const { user, logout, hasRole } = useAuth();
  const t = useT();
  const link = (to: string, text: string) => (
    <NavLink to={to} end={to === '/'}>
      {t(text)}
    </NavLink>
  );
  return (
    <div className="shell">
      <nav className="nav">
        <div className="brand">
          {t('Personal Loan LOS')}
          <small>{t('Pre-approved limits')}</small>
        </div>
        <div className="section">{t('Origination')}</div>
        {link('/', 'Dashboard')}
        {hasRole('BRANCH_OFFICER', 'BRANCH_MANAGER') && link('/pre-assessment', 'Pre-assessment')}
        {hasRole('BRANCH_OFFICER') && link('/applications/new', 'New application')}
        {link('/applications', 'Applications')}
        {hasRole(...APPROVER_ROLES) && link('/queue', 'My approval queue')}
        <div className="section">{t('Portfolio')}</div>
        {link('/limits', 'Credit limits')}
        {hasRole('CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE', 'RISK_ADMIN', 'ADMIN') && link('/reviews', 'Limit reviews')}
        {link('/reports', 'Reports')}
        {hasRole('RISK_ADMIN', 'CREDIT_HEAD', 'ADMIN', 'CREDIT_MANAGER', 'CREDIT_ANALYST') && (
          <>
            <div className="section">{t('Configuration')}</div>
            {link('/config/product', 'Product & policy')}
            {link('/config/employers', 'Employers')}
            {link('/config/negative-list', 'Negative list')}
            {link('/config/eligibility-tests', 'Eligibility tests')}
            {hasRole('RISK_ADMIN', 'CREDIT_HEAD', 'ADMIN') && link('/config/change-requests', 'Change requests')}
          </>
        )}
        {hasRole('ADMIN', 'CREDIT_HEAD', 'RISK_ADMIN') && (
          <>
            <div className="section">{t('Administration')}</div>
            {hasRole('ADMIN') && link('/admin/users', 'Users')}
            {link('/admin/audit', 'Audit log')}
          </>
        )}
        <div className="section">{t('Reference')}</div>
        {link('/core-banking', 'Core banking (dummy)')}
        <div className="who">
          <b>{user?.fullName}</b>
          {user?.roles.map((r) => t(label(r))).join(', ')} · {user?.branchCode}
          <div style={{ marginTop: 10 }}><LangSwitch dark /></div>
          <div style={{ marginTop: 8 }}>
            <button className="small" onClick={logout}>{t('Sign out')}</button>
          </div>
        </div>
      </nav>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
