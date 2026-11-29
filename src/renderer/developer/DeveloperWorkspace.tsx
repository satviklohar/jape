import { useEffect, useState } from 'react';
import type { WorkspaceProps } from '../bridge';
import { Braces, Code2, Send, Server, Wrench } from 'lucide-react';
import { EmptyState, Spinner, WorkspaceShell, type NavItem } from '../components';
import { ApiPlayground } from './ApiPlayground';
import { JsonTools } from './JsonTools';
import { Localhost } from './Localhost';
import { Utilities } from './Utilities';
import { useDevStore } from './shared';
import './developer.css';

type Tab = 'api' | 'json' | 'utilities' | 'localhost';
const TABS: NavItem<Tab>[] = [
  { id: 'api', label: 'API Playground', icon: Send },
  { id: 'json', label: 'JSON Tools', icon: Braces },
  { id: 'utilities', label: 'Utilities', icon: Wrench },
  { id: 'localhost', label: 'Localhost', icon: Server },
];
const DESCRIPTIONS: Record<Tab, string> = {
  api: "Send HTTP requests through Chromium's network stack — no CORS, with environments and saved collections.",
  json: 'Format, validate, explore and compare JSON.',
  utilities: 'Encoders, converters and generators for everyday development.',
  localhost: 'Your local dev servers, one click away, with a quick health check.',
};
const isTab = (s: string | null): s is Tab => TABS.some((t) => t.id === s);

export function DeveloperWorkspace({ section, nonce }: WorkspaceProps) {
  const [tab, setTab] = useState<Tab>('api');
  // Every tab stays mounted once opened, so switching tabs keeps what you typed.
  const [visited, setVisited] = useState<Set<Tab>>(new Set(['api']));
  const { store, error, loading, reload } = useDevStore();

  const show = (t: Tab) => {
    setTab(t);
    setVisited((v) => (v.has(t) ? v : new Set(v).add(t)));
  };
  useEffect(() => {
    if (isTab(section)) show(section);
  }, [section, nonce]);

  const needsStore = tab === 'api' || tab === 'localhost';
  return (
    <WorkspaceShell name="Developer" icon={Code2} nav={TABS} value={tab} onChange={show} description={DESCRIPTIONS[tab]} railFooter="Requests run in an isolated session without your browser cookies.">
      {needsStore && !store && (
        loading ? (
          <div className="dev-loading">
            <Spinner label="Loading your collections and environments…" />
          </div>
        ) : (
          <EmptyState
            title="Couldn't load your developer data"
            text={error instanceof Error ? error.message : String(error ?? 'Unknown error')}
            action={
              <button className="wk-btn primary" onClick={reload}>
                Try again
              </button>
            }
          />
        )
      )}
      {store && visited.has('api') && (
        <div hidden={tab !== 'api'}>
          <ApiPlayground store={store} />
        </div>
      )}
      {visited.has('json') && (
        <div hidden={tab !== 'json'}>
          <JsonTools />
        </div>
      )}
      {visited.has('utilities') && (
        <div hidden={tab !== 'utilities'}>
          <Utilities />
        </div>
      )}
      {store && visited.has('localhost') && (
        <div hidden={tab !== 'localhost'}>
          <Localhost store={store} />
        </div>
      )}
    </WorkspaceShell>
  );
}
