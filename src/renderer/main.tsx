import { useSyncExternalStore, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import './ui.css'; // first: workspace stylesheets below build on it
import type { WorkspaceProps } from './bridge';
import { DeveloperWorkspace } from './developer/DeveloperWorkspace';
import { BusinessWorkspace } from './business/BusinessWorkspace';
import { AiWorkspace } from './ai/AiWorkspace';
import { PasswordsWorkspace } from './passwords/PasswordsWorkspace';
import { SecurityWorkspace } from './security/SecurityWorkspace';
import { Overlays } from './overlays/Overlays';

const WORKSPACES: Record<string, ComponentType<WorkspaceProps>> = {
  business: BusinessWorkspace,
  developer: DeveloperWorkspace,
  ai: AiWorkspace,
  passwords: PasswordsWorkspace,
  security: SecurityWorkspace,
};

// Which workspace is showing. Workspaces stay mounted once opened, so leaving one (to look at a
// tab) and coming back keeps whatever you were doing.
type HostState = { current: string | null; section: string | null; nonce: number; visited: string[] };
let hostState: HostState = { current: null, section: null, nonce: 0, visited: [] };
const listeners = new Set<() => void>();
const setHost = (next: Partial<HostState>) => {
  hostState = { ...hostState, ...next };
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function Host() {
  const s = useSyncExternalStore(subscribe, () => hostState);
  return (
    <>
      {s.visited.map((name) => {
        const Workspace = WORKSPACES[name];
        return (
          <div key={name} className="wk-host" hidden={name !== s.current}>
            <Workspace section={name === s.current ? s.section : null} nonce={s.nonce} />
          </div>
        );
      })}
    </>
  );
}

createRoot(document.getElementById('workspace-root')!).render(<Host />);
createRoot(document.getElementById('overlay-root')!).render(<Overlays />);

window.japeWorkspaces = {
  show(name, section) {
    if (!WORKSPACES[name]) return;
    setHost({
      current: name,
      section,
      nonce: hostState.nonce + 1,
      visited: hostState.visited.includes(name) ? hostState.visited : [...hostState.visited, name],
    });
  },
  hide() {
    setHost({ current: null, section: null });
  },
};
