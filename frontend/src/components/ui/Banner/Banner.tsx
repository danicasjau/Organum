import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from '../_internal/cn';
import { Button } from '../Button/Button';
import { Icon } from '../Icon/Icon';
import './Banner.css';

export type Severity = 'info' | 'success' | 'warning' | 'danger';

export function Banner({
  severity = 'info',
  title,
  children,
  onDismiss,
  className,
}: {
  severity?: Severity;
  title?: string;
  children: ReactNode;
  onDismiss?: () => void;
  className?: string;
}) {
  const iconName =
    severity === 'success' ? 'check-circle' : severity === 'info' ? 'info' : 'alert';

  return (
    <div
      data-ui="banner"
      role={severity === 'danger' || severity === 'warning' ? 'alert' : 'status'}
      data-severity={severity}
      className={cn('org-banner', className)}
    >
      <span className="org-banner__icon">
        <Icon name={iconName} size="md" />
      </span>
      <div className="org-banner__body">
        {title && <strong className="org-banner__title">{title}</strong>}
        <span>{children}</span>
      </div>
      {onDismiss && (
        <Button variant="icon" size="sm" aria-label="Dismiss" onClick={onDismiss}>
          <Icon name="close" size="sm" />
        </Button>
      )}
    </div>
  );
}

interface ToastItem {
  id: number;
  severity: Severity;
  message: string;
}

const ToastContext = createContext<{ push: (severity: Severity, message: string) => void } | null>(
  null,
);

/** Keep in sync with --toast-life / --toast-life-danger in Banner.css. */
const TOAST_LIFE_MS = 4500;
const TOAST_LIFE_DANGER_MS = 8000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const push = useCallback((severity: Severity, message: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.filter((t) => t.message !== message), { id, severity, message }]);
    window.setTimeout(
      () => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      },
      severity === 'danger' ? TOAST_LIFE_DANGER_MS : TOAST_LIFE_MS,
    );
  }, []);

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div className="org-toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            data-severity={t.severity}
            className="org-toast"
            role={t.severity === 'danger' ? 'alert' : 'status'}
          >
            <span>{t.message}</span>
            <Button
              variant="icon"
              size="sm"
              aria-label="Close toast"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
            >
              <Icon name="close" size="sm" />
            </Button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  return (
    ctx ?? {
      push: () => {
        /* no-op outside provider */
      },
    }
  );
}

/**
 * Bridge for page-level "flash" messages kept in state (e.g. "Temporary
 * password set…"): whenever `message` becomes non-empty it is shown as a
 * bottom-corner toast that disappears on its own, and the state is cleared.
 */
export function useFlashToast(
  message: string | null | undefined,
  clear: () => void,
  severity: Severity = 'success',
): void {
  const { push } = useToast();
  const clearRef = useRef(clear);
  clearRef.current = clear;
  useEffect(() => {
    if (!message) return;
    push(severity, message);
    clearRef.current();
  }, [message, severity, push]);
}
