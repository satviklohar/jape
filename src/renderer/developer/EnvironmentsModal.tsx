import { Plus } from 'lucide-react';
import { useState } from 'react';
import { EmptyState, Modal } from '../components';
import { newId, newRow, type EnvironmentState } from '../../developer/model';
import { KeyValueEditor } from './shared';

/** Edits all environments on a copy; nothing is stored until "Save". */
export function EnvironmentsModal({ value, encryption, onSave, onClose }: { value: EnvironmentState; encryption: boolean; onSave: (next: EnvironmentState) => Promise<unknown>; onClose: () => void }) {
  const [draft, setDraft] = useState<EnvironmentState>(() => structuredClone(value));
  const [selected, setSelected] = useState<string | null>(value.activeId ?? value.environments[0]?.id ?? null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const env = draft.environments.find((e) => e.id === selected) ?? null;

  const patchEnv = (p: Partial<(typeof draft.environments)[number]>) =>
    setDraft((d) => ({ ...d, environments: d.environments.map((e) => (e.id === selected ? { ...e, ...p } : e)) }));

  const add = () => {
    const id = newId();
    const n = draft.environments.length + 1;
    setDraft((d) => ({ ...d, environments: [...d.environments, { id, name: `Environment ${n}`, variables: [newRow('baseUrl', 'http://localhost:3000')] }] }));
    setSelected(id);
  };
  const duplicate = () => {
    if (!env) return;
    const id = newId();
    setDraft((d) => ({ ...d, environments: [...d.environments, { id, name: `${env.name} copy`, variables: env.variables.map((v) => ({ ...v, id: newId() })) }] }));
    setSelected(id);
  };
  const remove = () => {
    const rest = draft.environments.filter((e) => e.id !== selected);
    setDraft((d) => ({ environments: rest, activeId: d.activeId === selected ? null : d.activeId }));
    setSelected(rest[0]?.id ?? null);
  };
  const save = async () => {
    setBusy(true);
    try {
      await onSave(draft);
      onClose();
    } catch {
      // the store already showed a toast; keep the dialog open so nothing is lost
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Environments"
      wide
      onClose={onClose}
      footer={
        <>
          <button className="wk-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="wk-btn primary" onClick={save} disabled={busy}>
            Save environments
          </button>
        </>
      }
    >
      <p className="wk-muted wk-small">
        Use variables as <span className="wk-mono">{'{{name}}'}</span> in the URL, params, headers, auth and body. The active environment fills them in when you send.
      </p>
      {!encryption && <p className="wk-note">Secure storage isn't available on this system, so variable values are stored unencrypted.</p>}
      <div className="dev-env-layout">
        <div className="dev-env-list">
          {draft.environments.map((e) => (
            <button key={e.id} className={`dev-list-item ${e.id === selected ? 'on' : ''}`} onClick={() => {
                setSelected(e.id);
                setConfirmDelete(false);
              }}>
              <span className="dev-ellipsis">{e.name}</span>
              {draft.activeId === e.id && <span className="wk-badge green">active</span>}
            </button>
          ))}
          <button className="wk-btn small" onClick={add}>
            <Plus size={14} />
            New environment
          </button>
        </div>
        <div className="dev-env-edit">
          {!env ? (
            <EmptyState title="No environments yet" text="Create one for each place you run your API, e.g. Local, Staging and Production." action={<button className="wk-btn primary" onClick={add}>New environment</button>} />
          ) : (
            <div className="wk-stack">
              <div className="wk-row">
                <label className="wk-field dev-grow">
                  <span className="wk-label">Name</span>
                  <input className="wk-input" value={env.name} onChange={(e) => patchEnv({ name: e.target.value })} />
                </label>
                <label className="wk-check dev-self-end">
                  <input type="checkbox" checked={draft.activeId === env.id} onChange={(e) => setDraft((d) => ({ ...d, activeId: e.target.checked ? env.id : null }))} />
                  Active
                </label>
              </div>
              <KeyValueEditor rows={env.variables} onChange={(variables) => patchEnv({ variables })} keyLabel="Variable" valueLabel="Value" addLabel="Add variable" />
              <div className="wk-row">
                <button className="wk-btn small" onClick={duplicate}>
                  Duplicate
                </button>
                {confirmDelete ? (
                  <>
                    <span className="wk-small">
                      Delete "{env.name}" and its {env.variables.length} variable{env.variables.length === 1 ? '' : 's'}?
                    </span>
                    <button
                      className="wk-btn small primary dev-danger-fill"
                      onClick={() => {
                        remove();
                        setConfirmDelete(false);
                      }}
                    >
                      Delete
                    </button>
                    <button className="wk-btn small ghost" onClick={() => setConfirmDelete(false)}>
                      Keep
                    </button>
                  </>
                ) : (
                  <button className="wk-btn small danger" onClick={() => setConfirmDelete(true)}>
                    Delete environment
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
