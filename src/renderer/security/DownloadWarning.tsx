import { useEffect, useState } from 'react';
import { AppWindow, Coffee, FileTerminal, FileWarning, HardDrive, Package, Settings2, Smartphone } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { DownloadWarningInfo, RiskKind } from '../../security/download-risk';
import { invoke, onEvent } from '../bridge';
import { Spinner, toast } from '../components';
import './download-warning.css';

// "Keep or discard?" for downloads that can run code (apps, installers, scripts…). The download
// stays paused in the main process until one of the buttons is pressed; nothing here decides on
// its own. Shown bottom-right: clear of the "Save password?" and permission prompts that sit under
// the toolbar, and of the page's status bubble (bottom-left) and toasts (bottom-centre).

const ICONS: Record<RiskKind, LucideIcon> = {
  'mac-app': HardDrive,
  installer: Package,
  script: FileTerminal,
  profile: Settings2,
  windows: AppWindow,
  android: Smartphone,
  linux: Package,
  java: Coffee,
  disguised: FileWarning,
  'hidden-characters': FileWarning,
};

// What Gatekeeper does for this kind of file once it's kept (Jape marks downloads as quarantined).
function gatekeeperNote(kind: RiskKind): string {
  if (kind === 'mac-app' || kind === 'installer') return 'If you keep it, macOS Gatekeeper still checks the app or installer the first time you open it.';
  if (kind === 'script') return 'Gatekeeper doesn\'t check scripts you run in Terminal.';
  return 'Jape judges files by type; it hasn\'t scanned this one.';
}

function formatBytes(n: number): string {
  if (!n) return '';
  const units = ['bytes', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

export function DownloadWarning() {
  const [queue, setQueue] = useState<DownloadWarningInfo[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const add = (w: DownloadWarningInfo) => setQueue((q) => (q.some((x) => x.id === w.id) ? q : [...q, w]));
    const offWarn = onEvent<DownloadWarningInfo>('sec:downloadWarning', add);
    const offDone = onEvent<{ id: number }>('sec:downloadWarningDone', ({ id }) => setQueue((q) => q.filter((x) => x.id !== id)));
    // Warnings raised before this mounted (or before a UI reload) are still waiting.
    invoke<DownloadWarningInfo[]>('sec:pendingDownloads')
      .then((list) => (list ?? []).forEach(add))
      .catch(() => {});
    return () => {
      offWarn();
      offDone();
    };
  }, []);

  const current = queue[0];
  if (!current) return null;
  const Icon = ICONS[current.kind] ?? FileWarning;
  const site = current.host || 'the site it came from';
  const size = formatBytes(current.size);

  async function decide(decision: 'keep' | 'discard') {
    setBusy(true);
    try {
      await invoke('sec:downloadDecision', current.id, decision);
      toast(decision === 'keep' ? `Downloading ${current.filename}` : `Discarded ${current.filename}`);
    } catch {
      toast('Couldn\'t reach the download. Try again from the Downloads panel.');
    } finally {
      setQueue((q) => q.filter((x) => x.id !== current.id));
      setBusy(false);
    }
  }

  return (
    <div className="dl-warning" role="alertdialog" aria-live="assertive" aria-labelledby="dl-warning-title" aria-describedby="dl-warning-text">
      <header>
        <span className="dl-warning-icon" aria-hidden="true">
          <Icon size={16} />
        </span>
        <div className="dl-warning-file">
          <strong id="dl-warning-title" title={current.filename}>
            {current.filename}
          </strong>
          <span className="wk-muted wk-small">
            {[current.host || null, size || null].filter(Boolean).join(' · ') || 'Download paused'}
          </span>
        </div>
        {queue.length > 1 && <span className="dl-warning-count">1 of {queue.length}</span>}
      </header>
      <p id="dl-warning-text">
        This kind of file can run code on your Mac. Only keep it if you trust <strong>{site}</strong>.
      </p>
      <p className="wk-muted wk-small">
        {current.reason} {gatekeeperNote(current.kind)}
      </p>
      <footer>
        <span className="wk-muted wk-small">Paused until you choose</span>
        <span className="wk-spacer" />
        <button className="wk-btn" disabled={busy} onClick={() => decide('keep')}>
          Keep
        </button>
        <button className="wk-btn primary" disabled={busy} onClick={() => decide('discard')}>
          {busy ? <Spinner /> : 'Discard'}
        </button>
      </footer>
    </div>
  );
}
