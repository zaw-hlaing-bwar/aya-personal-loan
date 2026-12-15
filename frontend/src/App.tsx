import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { ApplicationsPage } from './pages/ApplicationsPage';
import { NewApplicationPage } from './pages/NewApplicationPage';
import { PreAssessmentPage } from './pages/PreAssessmentPage';
import { ApplicationDetailPage } from './pages/ApplicationDetailPage';
import { CreditLimitsPage } from './pages/CreditLimitsPage';
import { ProductConfigPage } from './pages/ProductConfigPage';
import { ReportsPage } from './pages/ReportsPage';
import { ProductConfigEditPage } from './pages/ProductConfigEditPage';
import { EmployersPage } from './pages/EmployersPage';
import { NegativeListPage } from './pages/NegativeListPage';
import { ChangeRequestsPage } from './pages/ChangeRequestsPage';
import { UsersPage } from './pages/UsersPage';
import { AuditPage } from './pages/AuditPage';
import { CoreBankingPage } from './pages/CoreBankingPage';
import { LimitReviewsPage } from './pages/LimitReviewsPage';
import { EligibilityPage } from './pages/EligibilityPage';
import { WorkflowsPage } from './pages/WorkflowsPage';
import { WorkflowEditPage } from './pages/WorkflowEditPage';

function Routed() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <LoginPage />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<DashboardPage />} />
        <Route path="pre-assessment" element={<PreAssessmentPage />} />
        <Route path="applications" element={<ApplicationsPage scope="all" />} />
        <Route path="applications/new" element={<NewApplicationPage />} />
        <Route path="applications/:id" element={<ApplicationDetailPage />} />
        <Route path="queue" element={<ApplicationsPage scope="queue" />} />
        <Route path="limits" element={<CreditLimitsPage />} />
        <Route path="reviews" element={<LimitReviewsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="config/product" element={<ProductConfigPage />} />
        <Route path="config/product/edit" element={<ProductConfigEditPage />} />
        <Route path="config/employers" element={<EmployersPage />} />
        <Route path="config/negative-list" element={<NegativeListPage />} />
        <Route path="config/workflows" element={<WorkflowsPage />} />
        <Route path="config/workflows/:key/edit" element={<WorkflowEditPage />} />
        <Route path="config/change-requests" element={<ChangeRequestsPage />} />
        <Route path="config/eligibility-tests" element={<EligibilityPage />} />
        <Route path="admin/users" element={<UsersPage />} />
        <Route path="admin/audit" element={<AuditPage />} />
        <Route path="core-banking" element={<CoreBankingPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routed />
      </BrowserRouter>
    </AuthProvider>
  );
}
