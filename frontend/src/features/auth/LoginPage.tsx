import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Banner,
  BrandWordmark,
  Button,
  Checkbox,
  Dialog,
  Icon,
  Panel,
  PasswordField,
  Stack,
  Text,
  TextField,
  Topbar,
} from '../../components/ui';
import { ApiHttpError, apiClient, type FsBrowseResponse } from '../../lib/api/client';
import { v04 } from '../../lib/api/v04';
import { useAuthStore } from './authStore';
import './AuthPages.css';

const DEFAULT_STARTER_DEPTS = 'Modeling, Rigging, Animation, FX, Lighting, Lookdev, Compositing';

export function LoginPage({
  theme,
  onToggleTheme,
}: {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}) {
  const navigate = useNavigate();
  const auth = useAuthStore((s) => s.auth);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const autoLogoutNotice = useAuthStore((s) => s.autoLogoutNotice);
  const setAuth = useAuthStore((s) => s.setAuth);
  const refreshBootstrap = useAuthStore((s) => s.refreshBootstrap);
  const clearNotice = useAuthStore((s) => s.clearNotice);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const resetToken = searchParams.get('reset');
  const [error, setError] = useState<string | null>(null);
  /** Which field the last failed sign-in was about. */
  const [badField, setBadField] = useState<'username' | 'password' | null>(null);
  const [capsLock, setCapsLock] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);

  const [projName, setProjName] = useState('');
  const [projPath, setProjPath] = useState('');
  const [addStarters, setAddStarters] = useState(true);
  const [starterList, setStarterList] = useState(DEFAULT_STARTER_DEPTS);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [browseData, setBrowseData] = useState<FsBrowseResponse | null>(null);
  const [browseError, setBrowseError] = useState<string | null>(null);
  /** What "Use Current Folder" does: fill the create form, or locate a moved project. */
  const [browseMode, setBrowseMode] = useState<'create' | 'locate'>('create');
  const [bootError, setBootError] = useState<string | null>(null);

  const loadBootstrap = useCallback(async () => {
    try {
      await refreshBootstrap();
      setBootError(null);
    } catch (err) {
      setBootError(
        err instanceof Error && err.message
          ? `Cannot reach the ORGANUM server: ${err.message}`
          : 'Cannot reach the ORGANUM server.',
      );
    }
  }, [refreshBootstrap]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (auth && !auth.user.must_change_password) {
      navigate('/projects', { replace: true });
    }
  }, [auth, navigate]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBadField(null);
    clearNotice();
    setSubmitting(true);
    try {
      const me = await v04.login(username.trim(), password, remember);
      setAuth(me);
      if (!me.user.must_change_password) {
        navigate('/projects', { replace: true });
      }
    } catch (err) {
      const code = err instanceof ApiHttpError ? err.code : '';
      setError(err instanceof Error ? err.message : 'Sign-in failed');
      if (code === 'unknown_user') {
        setBadField('username');
        usernameRef.current?.select();
      } else if (code === 'wrong_password') {
        setBadField('password');
        setPassword('');
        passwordRef.current?.focus();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const watchCaps = (e: KeyboardEvent<HTMLInputElement>) =>
    setCapsLock(e.getModifierState('CapsLock'));

  const handleCreateInitialAccount = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await apiClient.createInitialAccount({
        username: username.trim(),
        display_name: displayName.trim() || username.trim(),
        password,
      });
      await refreshBootstrap();
      setNotice('Administrator account created. Continue by creating or locating a project.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Account setup failed');
    } finally {
      setSubmitting(false);
    }
  };

  const forgot = async () => {
    setError(null);
    try {
      await v04.forgotPassword(username.trim());
      setNotice(
        'If the account has an email and email is configured, a reset link is on its way. ' +
          'Otherwise ask an administrator.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    }
  };

  const handleReset = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await v04.resetPassword(resetToken ?? '', password);
      setPassword('');
      setSearchParams({}, { replace: true });
      setNotice('Password changed. Sign in with the new one.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setSubmitting(false);
    }
  };

  const openBrowser = async (path = '', mode?: 'create' | 'locate') => {
    if (mode) setBrowseMode(mode);
    setBrowseError(null);
    try {
      let data: FsBrowseResponse;
      try {
        data = await apiClient.browseFs(path);
      } catch (err) {
        // A stale/missing folder: start browsing from the default location instead.
        if (!path) throw err;
        data = await apiClient.browseFs('');
      }
      setBrowseData(data);
      setBrowseOpen(true);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Unable to browse server filesystem');
    }
  };

  const handleCreateFirstProject = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const depts = addStarters
        ? starterList
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      const created = await apiClient.createProject({
        name: projName.trim(),
        path: projPath.trim(),
        starter_departments: depts,
      });
      if (password) {
        try {
          const me = await v04.login(username.trim(), password, false);
          setAuth(me);
          navigate('/projects', { replace: true });
          void refreshBootstrap().catch((err: unknown) => {
            console.error('Unable to refresh first-run status after sign-in', err);
          });
        } catch (err) {
          await refreshBootstrap();
          setNotice(`Project '${created.name}' is ready.`);
          setError(
            err instanceof Error
              ? `Project created, but automatic sign-in failed: ${err.message}`
              : 'Project created, but automatic sign-in failed.',
          );
        }
      } else {
        await refreshBootstrap();
        setNotice(`Project '${created.name}' is ready. Sign in to continue.`);
        setUsername('admin');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Project creation failed');
    } finally {
      setSubmitting(false);
    }
  };

  const locateProject = async (path: string) => {
    setError(null);
    setSubmitting(true);
    try {
      const opened = await apiClient.openProject(path);
      setBrowseOpen(false);
      await refreshBootstrap();
      setNotice(`Project '${opened.name}' was found.`);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Could not open that folder');
    } finally {
      setSubmitting(false);
    }
  };

  const isBootstrapMode = Boolean(bootstrap?.bootstrap_allowed);
  const setupRequired = Boolean(bootstrap?.setup_required);
  const staleProjects = bootstrap?.stale_projects ?? [];

  return (
    <div className="org-login-shell" data-ui="login-page">
      <Topbar
        left={<BrandWordmark label="ORGANUM" />}
        right={
          <Button
            size="sm"
            variant="icon"
            aria-label="Toggle theme"
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            onClick={onToggleTheme}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size="sm" />
          </Button>
        }
      />

      <main className="org-login-main">
        <div className="org-login-card">
          <Panel
            title={
              bootError
                ? 'Server Unreachable'
                : setupRequired
                  ? 'Initialize ORGANUM'
                : isBootstrapMode
                  ? 'Create Project'
                  : 'Sign In — ORGANUM'
            }
          >
            <Stack gap="2">
              {bootError && (
                <>
                  <Banner severity="danger">{bootError}</Banner>
                  <Text size="sm" variant="muted">
                    Start the backend (see docs/LAUNCHING.md), then retry.
                  </Text>
                  <div className="org-auth-actions">
                    <Button size="sm" variant="primary" onClick={() => void loadBootstrap()}>
                      Retry
                    </Button>
                  </div>
                </>
              )}
              {autoLogoutNotice && <Banner severity="warning">{autoLogoutNotice}</Banner>}
              {notice && <Banner severity="info">{notice}</Banner>}
              {error && <Banner severity="danger">{error}</Banner>}
              {!browseOpen && browseError && <Banner severity="danger">{browseError}</Banner>}

              {bootError ? null : !bootstrap ? (
                <Text size="sm" variant="muted">Checking server…</Text>
              ) : setupRequired ? (
                <Text size="sm" variant="muted">
                  Create the first administrator account to initialize this installation.
                </Text>
              ) : isBootstrapMode ? (
                <form
                  onSubmit={handleCreateFirstProject}
                  className="org-auth-form"
                  data-ui="bootstrap-create-project"
                >
                  <Stack gap="2">
                    {staleProjects.length > 0 && (
                      <Banner severity="warning">
                        <div data-ui="stale-projects">
                          {staleProjects.map((sp) => (
                            <div key={sp.uuid} className="org-auth-stale">
                              <span>
                                Project <strong>{sp.name}</strong> was not found at{' '}
                                <code>{sp.path}</code>.
                              </span>
                              <Button
                                size="sm"
                                onClick={() => void openBrowser(sp.path, 'locate')}
                              >
                                Locate…
                              </Button>
                            </div>
                          ))}
                          <span>Locate the moved folder, or create a new project below.</span>
                        </div>
                      </Banner>
                    )}
                    <Banner severity="info">
                      No projects exist yet. Create your first project to finish setting up
                      ORGANUM. You will be signed in automatically.
                    </Banner>
                    <label className="org-auth-field">
                      <Text size="sm" variant="muted">Project Name</Text>
                      <TextField
                        value={projName}
                        onChange={(e) => setProjName(e.target.value)}
                        placeholder="My Show"
                        required
                      />
                    </label>
                    <label className="org-auth-field">
                      <Text size="sm" variant="muted">Project Directory</Text>
                      <div className="org-auth-row">
                        <TextField
                          value={projPath}
                          onChange={(e) => setProjPath(e.target.value)}
                          placeholder="M:\Projects\MyShow"
                          required
                        />
                        <Button size="sm" onClick={() => void openBrowser(projPath, 'create')}>
                          Browse…
                        </Button>
                      </div>
                    </label>
                    <Checkbox
                      label="Add starter departments"
                      checked={addStarters}
                      onChange={setAddStarters}
                    />
                    {addStarters && (
                      <label className="org-auth-field">
                        <Text size="sm" variant="muted">Starter Departments (comma-separated)</Text>
                        <TextField
                          value={starterList}
                          onChange={(e) => setStarterList(e.target.value)}
                        />
                      </label>
                    )}
                    <div className="org-auth-actions">
                      <Button type="submit" size="sm" variant="primary" disabled={submitting}>
                        {submitting ? 'Creating...' : 'Create Project'}
                      </Button>
                    </div>
                  </Stack>
                </form>
              ) : resetToken ? (
                <form onSubmit={handleReset} className="org-auth-form">
                  <Stack gap="2">
                    <label className="org-auth-field">
                      <Text size="sm" variant="muted">New password (at least 10 characters)</Text>
                      <PasswordField
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete="new-password"
                        required
                        minLength={10}
                      />
                    </label>
                    <div className="org-auth-actions">
                      <Button type="submit" size="sm" variant="primary" disabled={submitting}>
                        Set password
                      </Button>
                    </div>
                  </Stack>
                </form>
              ) : (
                <form onSubmit={handleLogin} className="org-auth-form">
                  <Stack gap="2">
                    <label className="org-auth-field">
                      <Text size="sm" variant="muted">Username</Text>
                      <TextField
                        ref={usernameRef}
                        value={username}
                        onChange={(e) => {
                          setUsername(e.target.value);
                          if (badField === 'username') setBadField(null);
                        }}
                        placeholder="username"
                        autoComplete="username"
                        autoFocus
                        required
                        aria-invalid={badField === 'username'}
                        aria-describedby={badField === 'username' ? 'org-login-hint' : undefined}
                        error={badField === 'username'}
                      />
                      {badField === 'username' && (
                        <Text size="sm" variant="danger" id="org-login-hint">
                          No account with this username. Check the spelling.
                        </Text>
                      )}
                    </label>
                    <label className="org-auth-field">
                      <Text size="sm" variant="muted">Password</Text>
                      <PasswordField
                        ref={passwordRef}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (badField === 'password') setBadField(null);
                        }}
                        onKeyUp={watchCaps}
                        onKeyDown={watchCaps}
                        placeholder="••••••••••"
                        autoComplete="current-password"
                        required
                        aria-invalid={badField === 'password'}
                        aria-describedby={badField === 'password' ? 'org-login-hint' : undefined}
                        error={badField === 'password'}
                      />
                      {badField === 'password' && (
                        <Text size="sm" variant="danger" id="org-login-hint">
                          The password is not correct for this account.
                        </Text>
                      )}
                      {capsLock && (
                        <Text size="sm" variant="muted">
                          Caps Lock is on.
                        </Text>
                      )}
                    </label>
                    <Checkbox label="Remember me" checked={remember} onChange={setRemember} />
                    <div className="org-auth-actions">
                      <Button
                        size="sm"
                        disabled={submitting || !username.trim()}
                        title="Type your username first"
                        onClick={() => void forgot()}
                      >
                        Forgot password
                      </Button>
                      <Button type="submit" size="sm" variant="primary" disabled={submitting}>
                        {submitting ? 'Signing in...' : 'Sign In'}
                      </Button>
                    </div>
                  </Stack>
                </form>
              )}
            </Stack>
          </Panel>
        </div>
      </main>

      <Dialog
        open={setupRequired}
        onOpenChange={() => undefined}
        title="Create your administrator account"
      >
        <form onSubmit={handleCreateInitialAccount} className="org-auth-form" data-ui="initial-account-setup">
          <Stack gap="2">
            <Text size="sm" variant="muted">
              This account will be the administrator for your ORGANUM installation. No account
              will be created until you submit this form.
            </Text>
            {error && <Banner severity="danger">{error}</Banner>}
            <label className="org-auth-field">
              <Text size="sm" variant="muted">Username</Text>
              <TextField
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
                minLength={2}
                maxLength={64}
              />
            </label>
            <label className="org-auth-field">
              <Text size="sm" variant="muted">Full name</Text>
              <TextField
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="name"
                maxLength={128}
                placeholder="Administrator"
              />
            </label>
            <label className="org-auth-field">
              <Text size="sm" variant="muted">Password (at least 10 characters)</Text>
              <PasswordField
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={10}
                maxLength={256}
              />
            </label>
            <label className="org-auth-field">
              <Text size="sm" variant="muted">Confirm password</Text>
              <PasswordField
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={10}
                maxLength={256}
              />
            </label>
            <div className="org-auth-actions">
              <Button type="submit" size="sm" variant="primary" disabled={submitting}>
                {submitting ? 'Creating account...' : 'Create Administrator'}
              </Button>
            </div>
          </Stack>
        </form>
      </Dialog>

      <Dialog
        open={browseOpen}
        onOpenChange={setBrowseOpen}
        title={browseMode === 'locate' ? 'Locate Existing Project' : 'Choose Project Directory'}
      >
        <Panel title={browseData?.current_path ?? 'Filesystem'}>
          <Stack gap="2">
            {browseOpen && browseError && <Banner severity="danger">{browseError}</Banner>}
            <div className="org-auth-row">
              {browseData?.parent_path && (
                <Button size="sm" onClick={() => void openBrowser(browseData.parent_path ?? '')}>
                  Up
                </Button>
              )}
              <Button
                size="sm"
                variant="primary"
                disabled={submitting}
                onClick={() => {
                  if (!browseData) return;
                  if (browseMode === 'locate') {
                    void locateProject(browseData.current_path);
                    return;
                  }
                  setProjPath(browseData.current_path);
                  setBrowseOpen(false);
                }}
              >
                {browseMode === 'locate' ? 'Open Project Here' : 'Use Current Folder'}
              </Button>
            </div>
            <div className="org-fs-list">
              {(browseData?.directories ?? []).map((d) => (
                <button
                  key={d.path}
                  type="button"
                  className="org-fs-item"
                  onClick={() => void openBrowser(d.path)}
                >
                  {d.name}
                </button>
              ))}
            </div>
          </Stack>
        </Panel>
      </Dialog>
    </div>
  );
}
