import { Plus, X } from 'lucide-react';
import { useCallback, useState, type ReactNode } from 'react';
import { invoke } from '../bridge';
import { copyText, Modal, toast, useAsync } from '../components';
import { newRow, type Collection, type DevState, type EnvironmentState, type HistoryEntry, type KeyValueRow, type LocalSite } from '../../developer/model';

// Building blocks used by several Developer tabs: the persisted state, key/value row editor,
// prompt and confirm dialogs, and a copy button.

export interface DevStore {
  state: DevState;
  saveCollections(next: Collection[]): Promise<Collection[]>;
  saveEnvironments(next: EnvironmentState): Promise<EnvironmentState>;
  addHistory(entry: Omit<HistoryEntry, 'id'>): Promise<void>;
  clearHistory(): Promise<void>;
  saveSites(next: LocalSite[]): Promise<LocalSite[]>;
}

/** Loads dev:state once and offers save functions that update the UI with what the main process stored. */
export function useDevStore() {
  const { data, error, loading, reload, setData } = useAsync(() => invoke<DevState>('dev:state'), []);

  // Optimistic: show `next` at once, then replace it with the validated copy from the main process.
  const save = useCallback(
    async <K extends 'collections' | 'environments' | 'sites'>(key: K, channel: string, next: DevState[K]): Promise<DevState[K]> => {
      setData((prev) => (prev ? { ...prev, [key]: next } : prev));
      try {
        const stored = await invoke<DevState[K]>(channel, next);
        setData((prev) => (prev ? { ...prev, [key]: stored } : prev));
        return stored;
      } catch (err) {
        toast(`Couldn't save: ${err instanceof Error ? err.message : String(err)}`);
        reload();
        throw err;
      }
    },
    [setData, reload],
  );

  const store: DevStore | null = data
    ? {
        state: data,
        saveCollections: (next) => save('collections', 'dev:saveCollections', next),
        saveEnvironments: (next) => save('environments', 'dev:saveEnvironments', next),
        saveSites: (next) => save('sites', 'dev:saveSites', next),
        async addHistory(entry) {
          try {
            const history = await invoke<HistoryEntry[]>('dev:addHistory', entry);
            setData((prev) => (prev ? { ...prev, history } : prev));
          } catch {
            toast("Couldn't save this request to history");
          }
        },
        async clearHistory() {
          await invoke('dev:clearHistory');
          setData((prev) => (prev ? { ...prev, history: [] } : prev));
        },
      }
    : null;
  return { store, error, loading, reload };
}

export function KeyValueEditor({
  rows,
  onChange,
  keyLabel = 'Key',
  valueLabel = 'Value',
  addLabel = 'Add row',
  secretValues = false,
}: {
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
  keyLabel?: string;
  valueLabel?: string;
  addLabel?: string;
  secretValues?: boolean;
}) {
  const patch = (id: string, p: Partial<KeyValueRow>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...p } : r)));
  return (
    <div className="dev-kv">
      {rows.length > 0 && (
        <div className="dev-kv-row dev-kv-head" aria-hidden="true">
          <span />
          <span className="wk-label">{keyLabel}</span>
          <span className="wk-label">{valueLabel}</span>
          <span />
        </div>
      )}
      {rows.map((r) => (
        <div className={`dev-kv-row ${r.enabled ? '' : 'off'}`} key={r.id}>
          <input type="checkbox" checked={r.enabled} onChange={(e) => patch(r.id, { enabled: e.target.checked })} aria-label="Enabled" title={r.enabled ? 'Enabled' : 'Disabled'} />
          <input className="wk-input code" value={r.key} placeholder={keyLabel} aria-label={keyLabel} onChange={(e) => patch(r.id, { key: e.target.value })} spellCheck={false} />
          <input
            className="wk-input code"
            value={r.value}
            placeholder={valueLabel}
            aria-label={valueLabel}
            type={secretValues ? 'password' : 'text'}
            onChange={(e) => patch(r.id, { value: e.target.value })}
            spellCheck={false}
          />
          <button className="wk-btn ghost icon" onClick={() => onChange(rows.filter((x) => x.id !== r.id))} aria-label="Remove row" title="Remove">
            <X size={14} />
          </button>
        </div>
      ))}
      <div>
        <button className="wk-btn small" onClick={() => onChange([...rows, newRow()])}>
          <Plus size={13} /> {addLabel}
        </button>
      </div>
    </div>
  );
}

/** Asks for one line of text. `onSubmit` may return an error message to keep the dialog open. */
export function PromptModal({
  title,
  label,
  initial = '',
  confirmLabel = 'Save',
  placeholder,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  initial?: string;
  confirmLabel?: string;
  placeholder?: string;
  onSubmit: (value: string) => string | void | Promise<string | void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!value.trim()) return setError(`${label} can't be empty.`);
    setBusy(true);
    try {
      const problem = await onSubmit(value.trim());
      if (problem) setError(problem);
      else onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="wk-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="wk-btn primary" onClick={submit} disabled={busy}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <label className="wk-field">
        <span className="wk-label">{label}</span>
        <input className="wk-input" value={value} placeholder={placeholder} autoFocus onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
      {error && <p className="wk-error">{error}</p>}
    </Modal>
  );
}

export function ConfirmModal({ title, children, confirmLabel = 'Delete', onConfirm, onClose }: { title: string; children: ReactNode; confirmLabel?: string; onConfirm: () => unknown; onClose: () => void }) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="wk-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="wk-btn primary dev-danger-fill"
            autoFocus
            onClick={async () => {
              await onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="dev-confirm-text">{children}</p>
    </Modal>
  );
}

export function CopyButton({ text, label = 'Copy', what = 'Copied', disabled }: { text: string; label?: string; what?: string; disabled?: boolean }) {
  return (
    <button
      className="wk-btn small"
      disabled={disabled || !text}
      onClick={() => copyText(text, what)}
    >
      {label}
    </button>
  );
}

/** Two or three mutually exclusive options as a compact button group. */
export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="dev-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={o.id === value} className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
