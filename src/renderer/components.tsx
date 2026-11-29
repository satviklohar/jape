import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, type LucideIcon, X } from 'lucide-react';
import { browser } from './bridge';

// Shared building blocks for every workspace. Styles are in ui.css (classes start with wk-).

export interface NavItem<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
  /** Optional number shown at the right of the item (only real counts — never placeholders). */
  count?: number | null;
}

/**
 * The frame every workspace uses: a section rail on the left, and a header (breadcrumb, title,
 * description, actions) above the scrolling content — like Stripe, Linear or Postman.
 */
export function WorkspaceShell<T extends string>({
  name,
  icon: Icon,
  nav,
  value,
  onChange,
  description,
  actions,
  railFooter,
  children,
}: {
  name: string;
  icon: LucideIcon;
  nav: NavItem<T>[];
  value: T;
  onChange: (id: T) => void;
  description?: ReactNode;
  actions?: ReactNode;
  railFooter?: ReactNode;
  children: ReactNode;
}) {
  const current = nav.find((n) => n.id === value);
  return (
    <div className="wk-shell">
      <nav className="wk-rail" aria-label={`${name} sections`}>
        <div className="wk-rail-head">
          <span className="wk-rail-logo">
            <Icon size={15} strokeWidth={2} />
          </span>
          <strong>{name}</strong>
        </div>
        <div className="wk-rail-items">
          {nav.map((item) => (
            <button key={item.id} className={`wk-rail-item ${item.id === value ? 'on' : ''}`} aria-current={item.id === value ? 'page' : undefined} onClick={() => onChange(item.id)}>
              <item.icon size={16} strokeWidth={1.8} />
              <span>{item.label}</span>
              {item.count != null && item.count > 0 && <span className="wk-rail-count">{item.count}</span>}
            </button>
          ))}
        </div>
        {railFooter && <div className="wk-rail-foot">{railFooter}</div>}
      </nav>
      <section className="wk-main">
        <header className="wk-header">
          <div className="wk-header-text">
            <div className="wk-crumbs">
              <span>{name}</span>
              <ChevronRight size={12} />
              <span>{current?.label}</span>
            </div>
            <h1>{current?.label ?? name}</h1>
            {description && <p>{description}</p>}
          </div>
          {actions && <div className="wk-actions">{actions}</div>}
        </header>
        <div className="wk-content">{children}</div>
      </section>
    </div>
  );
}

export function Page({ title, subtitle, actions, children }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="wk-page">
      <header className="wk-page-head">
        <div>
          <h1>{title}</h1>
          {subtitle && <p className="wk-muted">{subtitle}</p>}
        </div>
        {actions && <div className="wk-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void }) {
  return (
    <nav className="wk-tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} className={t.id === value ? 'on' : ''} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count != null && <span className="wk-count">{t.count}</span>}
        </button>
      ))}
    </nav>
  );
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`wk-card ${className}`}>
      {(title || actions) && (
        <header className="wk-card-head">
          {title && <h2>{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Field({ label, hint, children, className = '' }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`wk-field ${className}`}>
      <span className="wk-label">{label}</span>
      {children}
      {hint && <small className="wk-muted">{hint}</small>}
    </label>
  );
}

export function EmptyState({ title, text, action, icon: Icon }: { title: string; text?: ReactNode; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="wk-empty">
      {Icon && (
        <span className="wk-empty-icon">
          <Icon size={18} strokeWidth={1.8} />
        </span>
      )}
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p className="wk-error" role="alert">
      {error instanceof Error ? error.message : String(error)}
    </p>
  );
}

export const Spinner = ({ label }: { label?: string }) => (
  <span className="wk-spinner-wrap">
    <span className="wk-spinner" aria-hidden="true" />
    {label}
  </span>
);

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="wk-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`wk-modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <header className="wk-card-head">
          <h2>{title}</h2>
          <button className="wk-btn ghost icon" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </header>
        <div className="wk-modal-body">{children}</div>
        {footer && <footer className="wk-modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

/** Loads data with loading and error states; call reload() after changes. */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const result = await load();
      if (mine === seq.current) {
        setData(result);
        setError(null);
      }
    } catch (err) {
      if (mine === seq.current) setError(err);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

export async function copyText(text: string, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    browser().toast(what);
  } catch {
    browser().toast("Couldn't copy to the clipboard");
  }
}

export const toast = (message: string) => browser().toast(message);
