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

function Invite() { const { id = '' } = useParams(); return <InvitePartnersPage id={id} />; }
function Compare() { const { id = '' } = useParams(); return <ComparePage id={id} />; }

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
