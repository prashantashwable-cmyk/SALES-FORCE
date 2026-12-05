import { createBrowserRouter, Navigate, Outlet, RouterProvider } from 'react-router';
import { useAuth } from './lib/auth';
import { Shell } from './components/Shell';
import { Spinner } from './components/ui';
import { LoginPage } from './pages/Login';
import { HomePage } from './pages/Home';
import { ListPage } from './pages/ListPage';
import { RecordPage } from './pages/RecordPage';
import { useParams } from 'react-router';
import { ComparePage, InvitePartnersPage } from './panels/sales';
import { AdminPage } from './pages/Admin';
import { ApprovalDetailPage, ApprovalsPage, LeadImportPage, NotificationsPage, ProfilePage, ReportsPage, SyncPage, TasksPage } from './pages/Work';

function Invite() { const { id = '' } = useParams(); return <InvitePartnersPage id={id} />; }
function Compare() { const { id = '' } = useParams(); return <ComparePage id={id} />; }

function PartnerProfile() {
  const { me } = useAuth();
  const id = me?.user.partnerIds[0];
  return id ? <Navigate to={`/r/partner/${id}`} replace /> : <NotFound />;
}

function Gate() {
  const { me, loading } = useAuth();
  if (loading) return <Spinner label="Checking your session…" />;
  if (!me) return <LoginPage />;
  return <Outlet />;
}

function NotFound() {
  return <div className="p-6 text-sm text-slate-600">This page does not exist or you do not have access to it.</div>;
}

const router = createBrowserRouter([
  {
    element: <Gate />,
    children: [
      {
        element: <Shell />,
        children: [
          { index: true, element: <HomePage /> },
          { path: 'o/:object', element: <ListPage /> },
          { path: 'r/:object/:id', element: <RecordPage /> },
          { path: 'opportunities/:id/partners', element: <Invite /> },
          { path: 'opportunities/:id/compare', element: <Compare /> },
          { path: 'tasks', element: <TasksPage /> },
          { path: 'approvals', element: <ApprovalsPage /> },
          { path: 'approvals/:id', element: <ApprovalDetailPage /> },
          { path: 'notifications', element: <NotificationsPage /> },
          { path: 'reports', element: <ReportsPage /> },
          { path: 'sync', element: <SyncPage /> },
          { path: 'profile', element: <ProfilePage /> },
          { path: 'leads/import', element: <LeadImportPage /> },
          { path: 'admin', element: <Navigate to="/admin/users" replace /> },
          { path: 'admin/:section', element: <AdminPage /> },
          { path: 'partner-profile', element: <PartnerProfile /> },
          { path: 'login', element: <Navigate to="/" replace /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
