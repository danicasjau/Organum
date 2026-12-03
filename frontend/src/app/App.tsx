import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Suspense, lazy, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Spinner, ToastProvider, TooltipProvider } from '../components/ui';
import { ForcePasswordChangeDialog } from '../features/auth/ForcePasswordChangeDialog';
import { LoginPage } from '../features/auth/LoginPage';
import { DepartmentColorSync } from '../features/departments/DepartmentColorSync';
import { ReviewFeedbackSync } from '../features/reviews/ReviewFeedbackSync';
import { hasPerm, registerQueryClearer, useAuthStore } from '../features/auth/authStore';
import { NotifyChoiceHost } from '../features/notifications/NotifyChoice';
import { useProjectMode } from '../features/project/projectMode';
import { movedTo } from '../features/settings/settingsSections';
import { applyGui, themeInfo, useGui } from './guiPrefs';
import { LanguageSync } from './LanguageSync';
import { SettingsRouteBridge } from './SettingsRouteBridge';
import './App.css';

const loadViewerPage = () => import('../features/viewer/ViewerPage');
const loadTasksPage = () => import('../features/tasks/TasksPage');
const loadSettingsPage = () => import('../features/settings/SettingsPage');

const ViewerPage = lazy(() => loadViewerPage().then((m) => ({ default: m.ViewerPage })));
const TasksPage = lazy(() => loadTasksPage().then((m) => ({ default: m.TasksPage })));
const GalleryPage = lazy(() =>
  import('../gallery/GalleryPage').then((m) => ({ default: m.GalleryPage })),
);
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
const MyUserPage = lazy(() =>
  import('../features/me/MyUserPage').then((m) => ({ default: m.MyUserPage })),
);

const ProjectsPage = lazy(() =>
  import('../features/project/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
);
const ProjectRootsPage = lazy(() =>
  import('../features/project/AggregateViews').then((m) => ({ default: m.ProjectRootsPage })),
);
const AggregateTasksPage = lazy(() =>
  import('../features/project/AggregateViews').then((m) => ({ default: m.AggregateTasksPage })),
);
const ReviewPage = lazy(() =>
  import('../features/share/ReviewPage').then((m) => ({ default: m.ReviewPage })),
);
const StudiosPage = lazy(() =>
  import('../features/main/StudiosPage').then((m) => ({ default: m.StudiosPage })),
);
const ExecutiveCostPage = lazy(() =>
  import('../features/main/ExecutiveCostPage').then((m) => ({ default: m.ExecutiveCostPage })),
);
const ProjectCostPage = lazy(() =>
  import('../features/cost/ProjectCostPage').then((m) => ({ default: m.ProjectCostPage })),
);
const ProjectSharePage = lazy(() =>
  import('../features/cost/ProjectCostPage').then((m) => ({ default: m.ProjectSharePage })),
);
const DocsPage = lazy(() =>
  import('../features/docs/DocsPage').then((m) => ({ default: m.DocsPage })),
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

/** Old addresses keep working. */
function Moved() {
  const { pathname, search } = useLocation();
  return <Navigate to={movedTo(pathname, search) ?? '/projects'} replace />;
}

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
  const theme: ThemeMode = useGui((s) => themeInfo(s.theme).base);
  const toggleTheme = useGui((s) => s.toggleTheme);
  const density: DensityMode = useGui((s) => s.density);
  const setDensity = (d: DensityMode) => useGui.getState().set({ density: d });
  const [redline, setRedline] = useState(false);

  useEffect(() => {
    void bootstrapSession();
  }, [bootstrapSession]);

  useLayoutEffect(() => applyGui(useGui.getState()), []);

  useEffect(() => {
    document.documentElement.setAttribute('data-redline', redline ? 'true' : 'false');
  }, [redline]);

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ToastProvider>
          <DepartmentColorSync />
          <LanguageSync />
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
                  path="/studios"
                  element={
                    <RequireAuth need="super" anyProject>
                      <StudiosPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/costs"
                  element={
                    <RequireAuth need="cost.view" anyProject>
                      <ExecutiveCostPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route path="/project-settings" element={<Moved />} />
                <Route
                  path="/cost"
                  element={
                    <RequireAuth need="cost.view">
                      <ProjectCostPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route path="/super-cost" element={<Moved />} />
                <Route
                  path="/share"
                  element={
                    <RequireAuth need="share.create">
                      <ProjectSharePage theme={theme} onToggleTheme={toggleTheme} />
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
                <Route path="/users" element={<Moved />} />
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
                  path="/docs"
                  element={
                    <RequireAuth anyProject>
                      <DocsPage theme={theme} onToggleTheme={toggleTheme} />
                    </RequireAuth>
                  }
                />
                <Route path="/admin" element={<Moved />} />
                <Route path="/gallery/layering" element={<LayeringFixture />} />
                <Route
                  path="/gallery"
                  element={
                    <GalleryPage
                      theme={theme}
                      onToggleTheme={toggleTheme}
                      density={density}
                      onToggleDensity={() =>
                        setDensity(density === 'compact' ? 'comfortable' : 'compact')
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
