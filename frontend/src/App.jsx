import { useEffect, useState } from 'react';
import { createBrowserRouter, createRoutesFromElements, RouterProvider, Route, Navigate, Outlet, useParams, useMatch, useNavigate, useNavigationType, useLocation } from 'react-router-dom';
import { isValidVmRoute } from './utils/apiPath.js';
import { routeNode } from './utils/nodeRef.js';
import { AuthProvider, useAuth } from './contexts/AuthContext.jsx';
import { ConsoleSessionsProvider } from './contexts/ConsoleSessionsContext.jsx';
import { ConsoleSettingsProvider } from './contexts/ConsoleSettingsContext.jsx';
import { MinimizedWorkspace, OpenInWorkspace, workspacePath } from './contexts/MinimizedWorkspace.js';
import { FeedbackProvider } from './contexts/FeedbackContext.jsx';
import ReauthPrompt from './components/account/ReauthPrompt.jsx';
import Login from './pages/Login.jsx';
import AcceptInvite from './pages/AcceptInvite.jsx';
import WelcomePage from './pages/WelcomePage.jsx';
import Dashboard from './pages/Dashboard.jsx';
import VMPage from './pages/VMPage.jsx';
import VNCPage from './pages/VNCPage.jsx';
import SSHPage from './pages/SSHPage.jsx';
import SSHWorkspacesPage from './pages/SSHWorkspacesPage.jsx';
import AdminLayout from './pages/admin/AdminLayout.jsx';
import UsersPage from './pages/admin/UsersPage.jsx';
import RolesPage from './pages/admin/RolesPage.jsx';
import VLANsPage from './pages/admin/VLANsPage.jsx';
import AssignmentsPage from './pages/admin/AssignmentsPage.jsx';
import PVEHostsPage from './pages/admin/PVEHostsPage.jsx';
import TemplatesPage from './pages/admin/TemplatesPage.jsx';
import AuditLogPage from './pages/admin/AuditLogPage.jsx';
import NotificationsPage from './pages/admin/NotificationsPage.jsx';
import FirewallsPage from './pages/admin/FirewallsPage.jsx';
import PoliciesPage from './pages/admin/PoliciesPage.jsx';
import PortForwardingPage from './pages/admin/PortForwardingPage.jsx';
import LeasesPage from './pages/admin/LeasesPage.jsx';
import WorkflowsPage from './pages/admin/WorkflowsPage.jsx';
import SSHKeysPage from './pages/SSHKeysPage.jsx';
import AccountPage from './pages/AccountPage.jsx';
import ProvisionPage from './pages/ProvisionPage.jsx';
import WebsitesPage from './pages/WebsitesPage.jsx';
import AdminWebsitesPage from './pages/admin/WebsitesPage.jsx';
import OperationsPage from './pages/admin/OperationsPage.jsx';
import EnergyDataPage from './pages/admin/EnergyDataPage.jsx';
import EnergyBudgetPage from './pages/EnergyBudgetPage.jsx';
import SupportPage from './pages/SupportPage.jsx';
import RequestsPage from './pages/RequestsPage.jsx';
import PayPalPage from './pages/admin/PayPalPage.jsx';
import { adminRoutePermissions, makeCan } from './utils/navSections.js';
import PortalSearch from './components/search/PortalSearch.jsx';

// Refuse a console or VM page whose URL would send requests somewhere else.
function VmRoute({ children }) {
  const { node, vmid } = useParams();
  return isValidVmRoute(node, vmid) ? children : <Navigate to="/" replace />;
}

function PrivateRoute({ children, allow2faBypass }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex items-center justify-center h-screen text-gray-400">Loading...</div>;
  if (!user) return <Navigate to="/login" replace />;
  // If 2FA is required but not enabled, force user to account page to set it up
  if (user.require2fa && !user.twoFactorEnabled && !allow2faBypass) {
    return <Navigate to="/account" replace />;
  }
  return children;
}

function AdminRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  // Allow access if admin OR has any management permission
  const p = user.permissions || {};
  const hasAnyPerm = user.isAdmin || Object.values(p).some(v => v);
  if (!hasAnyPerm) return <Navigate to="/dashboard" replace />;
  return children;
}

function AdminPermissionRoute({ path, children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  const required = adminRoutePermissions(path);
  const can = makeCan(user);
  if (!required.length || !required.some(can)) {
    return (
      <div className="p-8 max-w-2xl">
        <h1 className="text-xl font-semibold text-white">Access denied</h1>
        <p className="text-sm text-gray-400 mt-2">Your account does not have permission to open this administration page.</p>
      </div>
    );
  }
  return children;
}

function AdminIndexRedirect() {
  const { user } = useAuth();
  const p = user?.permissions || {};
  const can = (perm) => user?.isAdmin || p[perm];
  // Redirect to the first admin page the user has access to
  if (can('canManageUsers')) return <Navigate to="/admin/users" replace />;
  if (can('canManageHosts')) return <Navigate to="/admin/hosts" replace />;
  if (can('canManageFirewalls')) return <Navigate to="/admin/firewalls" replace />;
  if (can('canManageTemplates')) return <Navigate to="/admin/templates" replace />;
  if (can('canManageVlans')) return <Navigate to="/admin/vlans" replace />;
  if (can('canManagePolicies')) return <Navigate to="/admin/policies" replace />;
  if (can('canManagePortForwards')) return <Navigate to="/admin/port-forwarding" replace />;
  if (can('canManageWebsites')) return <Navigate to="/admin/websites" replace />;
  if (can('canManageAssignments')) return <Navigate to="/admin/assignments" replace />;
  if (can('canViewAuditLog')) return <Navigate to="/admin/audit-log" replace />;
  return <Navigate to="/dashboard" replace />;
}

function RootRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to="/welcome" replace />;
}

// A data router (rather than <BrowserRouter>) so pages can block in-app
// navigation while they hold unsaved changes (useBlocker).
function RootLayout() {
  const { user } = useAuth();
  return (
    <ConsoleSettingsProvider>
      <ConsoleSessionsProvider>
        <WorkspaceRoutes key={user?.id} />
      </ConsoleSessionsProvider>
    </ConsoleSettingsProvider>
  );
}

// Keep the same component (and its SSH sockets) beside the route outlet.
// Only a minimize keeps a workspace alive outside /ssh.
function WorkspaceRoutes() {
  const match = useMatch(workspacePath);
  const navigate = useNavigate();
  const { pathname, search, hash, state } = useLocation();
  const [kept, setKept] = useState(null);
  const [returnTo, setReturnTo] = useState(null); // the page a workspace was opened from
  const [notice, setNotice] = useState('');
  // Back minimizes too: on a phone it is a swipe from the edge, and easy to do by
  // accident. The workspace reports itself here while it has connections.
  const [live, setLive] = useState(null);
  const action = useNavigationType();
  if (!match && !kept && live && action === 'POP') setKept({ id: String(live.id), name: live.name });

  // Both Close workspace and browser history can take us to the directory.
  // Never bring a closed project's sockets back on a later navigation.
  useEffect(() => {
    if (kept && match && match.params.workspaceId !== kept.id) setKept(null);
    if (match && !match.params.workspaceId && !state?.open) setReturnTo(null);
  }, [match, kept, state]);

  const minimize = (project, to) => {
    setKept({ id: String(project.id), name: project.name });
    navigate(to || returnTo || '/welcome');
  };
  const show = (to, options) => {
    setReturnTo({ pathname, search, hash });
    navigate(to, options);
  };
  const restore = () => show('/ssh/' + kept.id);
  const open = (vm, { files } = {}) => show(kept ? '/ssh/' + kept.id : '/ssh', { state: { open: { nodeRef: routeNode(vm), vmid: vm.vmid, files } } });
  return (
    <PortalSearch workspace={!match && kept ? { name: kept.name, restore } : null} inWorkspace={!!match?.params.workspaceId}>
      {(match || kept) && (
        <PrivateRoute>
          <SSHWorkspacesPage workspaceId={match ? match.params.workspaceId : kept.id}
            minimized={!match} onMinimize={minimize} onNotice={setNotice} onLive={setLive} />
        </PrivateRoute>
      )}
      {!match && (
        <MinimizedWorkspace.Provider value={kept && { name: kept.name, restore, notice }}>
          <OpenInWorkspace.Provider value={open}>
            <Outlet />
          </OpenInWorkspace.Provider>
        </MinimizedWorkspace.Provider>
      )}
    </PortalSearch>
  );
}

const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<RootLayout />}>
    <Route path="/login" element={<Login />} />
    {/* Public one-time invite redemption — outside PrivateRoute */}
    <Route path="/invite/:token" element={<AcceptInvite />} />

    <Route path="/" element={<PrivateRoute><RootRedirect /></PrivateRoute>} />

    <Route path="/welcome" element={<PrivateRoute><WelcomePage /></PrivateRoute>} />
    <Route path="/dashboard" element={<PrivateRoute><Dashboard /></PrivateRoute>} />
    <Route path="/energy/:tab?" element={<PrivateRoute><EnergyBudgetPage /></PrivateRoute>} />
    <Route path="/requests" element={<PrivateRoute><RequestsPage /></PrivateRoute>} />
    <Route path="/support" element={<PrivateRoute><SupportPage /></PrivateRoute>} />

    <Route path="/vm/:node/:vmid/:tab?/:view?" element={<PrivateRoute><VmRoute><VMPage /></VmRoute></PrivateRoute>} />
    <Route path="/vnc/:node/:vmid" element={<PrivateRoute><VmRoute><VNCPage /></VmRoute></PrivateRoute>} />
    <Route path="/ssh/:node/:vmid" element={<PrivateRoute><VmRoute><SSHPage /></VmRoute></PrivateRoute>} />
    {/* WorkspaceRoutes renders this page across route changes. */}
    <Route path={workspacePath} element={null} />
    <Route path="/provision" element={<PrivateRoute><ProvisionPage /></PrivateRoute>} />
    <Route path="/websites" element={<PrivateRoute><WebsitesPage /></PrivateRoute>} />
    <Route path="/ssh-keys" element={<PrivateRoute><SSHKeysPage /></PrivateRoute>} />
    <Route path="/account/:section?" element={<PrivateRoute allow2faBypass><AccountPage /></PrivateRoute>} />

    <Route path="/admin" element={<AdminRoute><AdminLayout /></AdminRoute>}>
      <Route index element={<AdminIndexRedirect />} />
      <Route path="users" element={<AdminPermissionRoute path="/admin/users"><UsersPage /></AdminPermissionRoute>} />
      <Route path="roles" element={<AdminPermissionRoute path="/admin/roles"><RolesPage /></AdminPermissionRoute>} />
      <Route path="vlans" element={<AdminPermissionRoute path="/admin/vlans"><VLANsPage /></AdminPermissionRoute>} />
      <Route path="assignments" element={<AdminPermissionRoute path="/admin/assignments"><AssignmentsPage /></AdminPermissionRoute>} />
      <Route path="hosts" element={<AdminPermissionRoute path="/admin/hosts"><PVEHostsPage /></AdminPermissionRoute>} />
      <Route path="energy-data/:tab?" element={<AdminPermissionRoute path="/admin/energy-data"><EnergyDataPage /></AdminPermissionRoute>} />
      <Route path="paypal/:tab?" element={<AdminPermissionRoute path="/admin/paypal"><PayPalPage /></AdminPermissionRoute>} />
      <Route path="operations" element={<AdminPermissionRoute path="/admin/operations"><OperationsPage /></AdminPermissionRoute>} />
      <Route path="firewalls" element={<AdminPermissionRoute path="/admin/firewalls"><FirewallsPage /></AdminPermissionRoute>} />
      <Route path="workflows/:trigger?" element={<AdminPermissionRoute path="/admin/workflows"><WorkflowsPage /></AdminPermissionRoute>} />
      <Route path="policies/:tab?" element={<AdminPermissionRoute path="/admin/policies"><PoliciesPage /></AdminPermissionRoute>} />
      <Route path="port-forwarding" element={<AdminPermissionRoute path="/admin/port-forwarding"><PortForwardingPage /></AdminPermissionRoute>} />
      <Route path="websites" element={<AdminPermissionRoute path="/admin/websites"><AdminWebsitesPage /></AdminPermissionRoute>} />
      <Route path="templates" element={<AdminPermissionRoute path="/admin/templates"><TemplatesPage /></AdminPermissionRoute>} />
      <Route path="leases" element={<AdminPermissionRoute path="/admin/leases"><LeasesPage /></AdminPermissionRoute>} />
      <Route path="notifications" element={<AdminPermissionRoute path="/admin/notifications"><NotificationsPage /></AdminPermissionRoute>} />
      <Route path="audit-log" element={<AdminPermissionRoute path="/admin/audit-log"><AuditLogPage /></AdminPermissionRoute>} />
    </Route>

    <Route path="*" element={<Navigate to="/" replace />} />
  </Route>,
));

function FeedbackBoundary({ children }) {
  const { user } = useAuth();
  const userKey = user?.id ?? user?.username ?? null;
  return (
    <FeedbackProvider resetKey={userKey}>
      {children}
      <ReauthPrompt key={userKey} />
    </FeedbackProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <FeedbackBoundary>
        <RouterProvider router={router} />
      </FeedbackBoundary>
    </AuthProvider>
  );
}
