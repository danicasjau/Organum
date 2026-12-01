import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Spinner, ToastProvider, TooltipProvider } from '../components/ui';
import { ForcePasswordChangeDialog } from '../features/auth/ForcePasswordChangeDialog';
import { LoginPage } from '../features/auth/LoginPage';
import { DepartmentColorSync } from '../features/departments/DepartmentColorSync';
import { ReviewFeedbackSync } from '../features/reviews/ReviewFeedbackSync';
import { hasPerm, registerQueryClearer, useAuthStore } from '../features/auth/authStore';
import { NotifyChoiceHost } from '../features/notifications/NotifyChoice';
import { useProjectMode } from '../features/project/projectMode';
import { SettingsRouteBridge } from './SettingsRouteBridge';
import './App.css';

const loadViewerPage = () => import('../features/viewer/ViewerPage');
const loadTasksPage = () => import('../features/tasks/TasksPage');
const loadUsersPage = () => import('../features/users/UsersPage');
const loadSettingsPage = () => import('../features/settings/SettingsPage');

const ViewerPage = lazy(() => loadViewerPage().then((m) => ({ default: m.ViewerPage })));
const TasksPage = lazy(() => loadTasksPage().then((m) => ({ default: m.TasksPage })));
const GalleryPage = lazy(() =>
  import('../gallery/GalleryPage').then((m) => ({ default: m.GalleryPage })),
);
const UsersPage = lazy(() => loadUsersPage().then((m) => ({ default: m.UsersPage })));
const SettingsPage = lazy(() => loadSettingsPage().then((m) => ({ default: m.SettingsPage })));

/** Warm the workspace chunks once signed in so the first tab switch doesn't wait on a download. */
function PrefetchWorkspaces() {
  const signedIn = useAuthStore((s) => Boolean(s.auth));
  useEffect(() => {
    if (!signedIn) return;
    const id = window.setTimeout(() => {
      void Promise.allSettled([
        loadViewerPage(),
        loadTasksPage(),
        loadUsersPage(),
        loadSettingsPage(),
      ]);
    }, 800);
    return () => window.clearTimeout(id);
  }, [signedIn]);
  return null;
}
const LayeringFixture = lazy(() =>
  import('../gallery/LayeringFixture').then((m) => ({ default: m.LayeringFixture })),
);
const AdminPage = lazy(() =>
  import('../features/admin/AdminPage').then((m) => ({ default: m.AdminPage })),
);
const MyUserPage = lazy(() =>
  import('../features/me/MyUserPage').then((m) => ({ default: m.MyUserPage })),
);

const ProjectsPage = lazy(() =>
  import('../features/project/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
);
const ProjectSettingsPage = lazy(() =>
  import('../features/project/ProjectSettingsPage').then((m) => ({
    default: m.ProjectSettingsPage,
  })),
);
const ProjectRootsPage = lazy(() =>
  import('../features/project/AggregateViews').then((m) => ({ default: m.ProjectRootsPage })),
);
const AggregateTasksPage = lazy(() =>
  import('../features/project/AggregateViews').then((m) => ({ default: m.AggregateTasksPage })),
);
const CostPage = lazy(() =>
  import('../features/cost/CostPage').then((m) => ({ default: m.CostPage })),
);
const SuperCostPage = lazy(() =>
  import('../features/cost/SuperCostPage').then((m) => ({ default: m.SuperCostPage })),
);
const SharePage = lazy(() =>
  import('../features/share/SharePage').then((m) => ({ default: m.SharePage })),
);
const ReviewPage = lazy(() =>
  import('../features/share/ReviewPage').then((m) => ({ default: m.ReviewPage })),
);
const NotificationsPage = lazy(() =>
  import('../features/notifications/NotificationsPage').then((m) => ({
    default: m.NotificationsPage,
  })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: false,
    },
  },
});

registerQueryClearer((mode) => {
  void queryClient.cancelQueries();
  if (mode === 'clear') {
    queryClient.clear();
  }
});

export type ThemeMode = 'dark' | 'light';
export type DensityMode = 'compact' | 'comfortable';

function ByMode({ single, several }: { single: ReactNode; several: ReactNode }) {
  const mode = useProjectMode((s) => s.mode);
  return <>{mode === 'single' ? single : several}</>;
}

function RequireAuth({
  requiredPerm,
  need,
  anyProject = false,
  children,
}: {
  requiredPerm?: string | string[];
  /** 'super' or a capability. Only hides the page: the API checks it again. */
  need?: string;
  /** Usable without belonging to any project. */
  anyProject?: boolean;
  children: ReactNode;
}) {
  const initialized = useAuthStore((s) => s.initialized);
  const auth = useAuthStore((s) => s.auth);

  if (!initialized) {
    return <Spinner label="Checking session" />;
  }
  if (!auth) {
    return <Navigate to="/login" replace />;
  }
  if (!anyProject && !auth.project_uuid && !auth.user.must_change_password) {
    return <Navigate to="/projects" replace />;
  }
  if (need && !auth.is_super && (need === 'super' || !auth.capabilities?.includes(need))) {
    return <Navigate to="/projects" replace />;
  }
  if (requiredPerm) {
    const perms = Array.isArray(requiredPerm) ? requiredPerm : [requiredPerm];
    if (!perms.some((p) => hasPerm(auth.permissions, p))) {
      return <Navigate to="/entities" replace />;
    }
  }
  return <>{children}</>;
}

export function App() {
  const bootstrapSession = useAuthStore((s) => s.bootstrapSession);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('organum.theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [density, setDensity] = useState<DensityMode>('compact');
  const [redline, setRedline] = useState(false);

  useEffect(() => {
    void bootstrapSession();
  }, [bootstrapSession]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('organum.theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-density', density);
  }, [density]);

  useEffect(() => {
    document.documentElement.setAttribute('data-redline', redline ? 'true' : 'false');
  }, [redline]);

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ToastProvider>
          <DepartmentColorSync />
          <ReviewFeedbackSync />
          <PrefetchWorkspaces />
          <BrowserRouter>
            <Suspense fallback={<Spinner label="Loading module" />}>
              <Routes>
                <Route path="/" element={<Navigate to="/projects" replace />} />
                <Route path="/review/:token" element={<ReviewPage />} />
                <Route
                  path="/projects"
                  element={
                    <RequireAuth anyProject>
                      <ProjectsPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/project-settings"
                  element={
                    <RequireAuth need="super">
                      <ProjectSettingsPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/cost"
                  element={
                    <RequireAuth need="cost.view">
                      <CostPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/super-cost"
                  element={
                    <RequireAuth need="super">
                      <SuperCostPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/share"
                  element={
                    <RequireAuth need="share.create">
                      <SharePage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/notifications"
                  element={
                    <RequireAuth anyProject>
                      <NotificationsPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/login"
                  element={<LoginPage theme={theme} onToggleTheme={toggleTheme} />}
                />
                <Route
                  path="/entities"
                  element={
                    <RequireAuth>
                      <ByMode
                        single={<ViewerPage theme={theme} onToggleTheme={toggleTheme} />}
                        several={<ProjectRootsPage theme={theme} onToggleTheme={toggleTheme} />}
                      />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/viewer"
                  element={
                    <RequireAuth>
                      <ViewerPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/tasks"
                  element={
                    <RequireAuth requiredPerm="task.view">
                      <ByMode
                        single={<TasksPage theme={theme} onToggleTheme={toggleTheme} />}
                        several={<AggregateTasksPage theme={theme} onToggleTheme={toggleTheme} />}
                      />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/users"
                  element={
                    <RequireAuth requiredPerm={['user.view', 'role.manage', 'rules.manage']}>
                      <UsersPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/me"
                  element={
                    <RequireAuth>
                      <MyUserPage
                        theme={theme}
                        onToggleTheme={toggleTheme}
                        density={density}
                        onChangeDensity={setDensity}
                      />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/settings"
                  element={
                    <RequireAuth>
                      <SettingsPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <RequireAuth requiredPerm={['role.manage', 'rules.manage']}>
                      <AdminPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route path="/gallery/layering" element={<LayeringFixture />} />
                <Route
                  path="/gallery"
                  element={
                    <GalleryPage
                      theme={theme}
                      onToggleTheme={toggleTheme}
                      density={density}
                      onToggleDensity={() =>
                        setDensity((d) => (d === 'compact' ? 'comfortable' : 'compact'))
                      }
                      redline={redline}
                      onToggleRedline={() => setRedline((r) => !r)}
                    />
                  }
                />
              </Routes>
              <ForcePasswordChangeDialog />
              <NotifyChoiceHost />
              <SettingsRouteBridge />
            </Suspense>
          </BrowserRouter>
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
