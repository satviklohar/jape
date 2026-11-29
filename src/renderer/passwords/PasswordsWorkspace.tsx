import { useEffect, useState } from 'react';
import { Import, KeyRound, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { WorkspaceProps } from '../bridge';
import { onEvent } from '../bridge';
import { EmptyState, useAsync, WorkspaceShell, type NavItem } from '../components';
import { pw } from './api';
import { Checkup, loadCheckup } from './Checkup';
import { ChromeImport } from './ChromeImport';
import { PasswordList, PasswordsLoading } from './PasswordList';
import './passwords.css';

type Section = 'passwords' | 'checkup' | 'import';
const isSection = (s: string | null): s is Section => s === 'passwords' || s === 'checkup' || s === 'import';
const DESCRIPTIONS: Record<Section, string> = {
  passwords: 'Logins Jape saved for you, encrypted with your macOS Keychain.',
  checkup: 'Find saved passwords that are weak, reused on several sites, or exposed in data breaches.',
  import: 'Bring your bookmarks, history and passwords over from Google Chrome.',
};

export function PasswordsWorkspace({ section, nonce }: WorkspaceProps) {
  const [tab, setTabState] = useState<Section>('passwords');
  const [importOpened, setImportOpened] = useState(false);
  const setTab = (t: Section) => {
    setTabState(t);
    if (t === 'import') setImportOpened(true);
  };
  const vault = useAsync(() => pw.state());
  const checkup = useAsync(loadCheckup);

  useEffect(() => {
    if (isSection(section)) setTab(section);
  }, [section, nonce]);
  // Saved from the "Save password?" prompt, a login was used, etc.
  useEffect(
    () =>
      onEvent('pw:changed', () => {
        vault.reload();
        checkup.reload();
      }),
    [vault.reload, checkup.reload],
  );

  const nav: NavItem<Section>[] = [
    { id: 'passwords', label: 'Passwords', icon: KeyRound, count: vault.data?.logins.length ?? null },
    { id: 'checkup', label: 'Checkup', icon: ShieldCheck, count: checkup.data?.logins.length ?? null },
    { id: 'import', label: 'Import', icon: Import },
  ];

  return (
    <WorkspaceShell name="Passwords" icon={KeyRound} nav={nav} value={tab} onChange={setTab} description={DESCRIPTIONS[tab]} railFooter="Stored only on this Mac, encrypted with your Keychain.">
      {tab === 'passwords' &&
        (vault.data ? (
          <PasswordList state={vault.data} reload={vault.reload} onImport={() => setTab('import')} />
        ) : vault.loading ? (
          <PasswordsLoading />
        ) : (
          <EmptyState
            icon={TriangleAlert}
            title="Couldn't load your passwords"
            text={errorText(vault.error)}
            action={
              <button className="wk-btn primary" onClick={vault.reload}>
                Try again
              </button>
            }
          />
        ))}
      {tab === 'checkup' &&
        (checkup.data && vault.data ? (
          <Checkup
            data={checkup.data}
            logins={vault.data.logins}
            encryption={vault.data.encryption}
            reload={() => {
              checkup.reload();
              vault.reload();
            }}
          />
        ) : checkup.loading || vault.loading ? (
          <PasswordsLoading />
        ) : (
          <EmptyState
            icon={TriangleAlert}
            title="Couldn't run Password Checkup"
            text={errorText(checkup.error ?? vault.error)}
            action={
              <button
                className="wk-btn primary"
                onClick={() => {
                  checkup.reload();
                  vault.reload();
                }}
              >
                Try again
              </button>
            }
          />
        ))}
      {/* Stays mounted so an import keeps running (and its result stays) while you look at passwords. */}
      {importOpened && (
        <div hidden={tab !== 'import'}>
          <ChromeImport encryption={vault.data?.encryption ?? true} onImported={vault.reload} />
        </div>
      )}
    </WorkspaceShell>
  );
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err ?? 'Unknown error'));
