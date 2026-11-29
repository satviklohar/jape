import { useCallback, useEffect, useRef, useState } from 'react';
import { browser, invoke, onEvent, type TabInfo, type WorkspaceProps } from '../bridge';
import { Columns2, FileCode2, FileText, KeyRound, Mail, MessageSquare, Sparkles, Table2, ExternalLink } from 'lucide-react';
import { Card, copyText, EmptyState, ErrorNote, Field, Modal, Spinner, toast, useAsync, WorkspaceShell, type NavItem } from '../components';
import { extractCsv, isSensitiveUrl, type AiTask, type ChatTurn } from '../../ai/prompts';
import './ai.css';

interface AiStatus {
  enabled: boolean;
  configured: boolean;
  source: 'env' | 'saved' | null;
  model: string;
  encryptionAvailable: boolean;
}
interface AiResult {
  text?: string;
  error?: string;
  servedBy?: string;
  truncated?: string[];
}

const TASKS: (NavItem<AiTask> & { placeholder: string; description: string; needsPages?: number })[] = [
  { id: 'ask', label: 'Ask', icon: MessageSquare, description: 'Chat with Claude, optionally about the tabs you attach.', placeholder: 'Ask anything — attach tabs to ask about them…' },
  { id: 'summarize', label: 'Summarize', icon: FileText, description: 'Key points and action items from one or more pages.', placeholder: 'Optional: what to focus on (e.g. "pricing and limits")', needsPages: 1 },
  { id: 'compare', label: 'Compare tabs', icon: Columns2, description: 'Side-by-side differences between two or more pages.', placeholder: 'Optional: what to compare on (e.g. "features and price for a 5-person team")', needsPages: 2 },
  { id: 'email', label: 'Write email', icon: Mail, description: 'Professional emails and follow-ups from a short brief.', placeholder: 'Who is it to, what should it say, and in what tone? e.g. "Follow up with Sam about the proposal I sent Monday, friendly, ask for a call this week"' },
  { id: 'code', label: 'Explain code', icon: FileCode2, description: 'What code does, plus bugs, edge cases and improvements.', placeholder: 'Paste code or an error message, or attach a docs page…' },
  { id: 'extract', label: 'Extract data', icon: Table2, description: 'Structured data from pages, ready to save as CSV.', placeholder: 'What to extract, e.g. "every product with name, price and rating"' },
];

export function AiWorkspace({ nonce }: WorkspaceProps) {
  const status = useAsync(() => invoke<AiStatus>('ai:status'));
  const [showKey, setShowKey] = useState(false);

  // Re-check when the workspace is reopened (the key may have been set elsewhere).
  useEffect(() => {
    if (nonce) status.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce]);

  const [task, setTask] = useState<AiTask>('ask');
  const s = status.data;
  const setEnabled = async (on: boolean) => {
    await invoke('ai:setEnabled', on);
    status.reload();
  };

  return (
    <WorkspaceShell
      name="AI Assistant"
      icon={Sparkles}
      nav={TASKS}
      value={task}
      onChange={setTask}
      description={TASKS.find((t) => t.id === task)!.description}
      railFooter={s?.configured ? `Claude · ${s.model}. Reads only the tabs you tick, when you press Run.` : 'Powered by Claude. Uses your own Anthropic API key.'}
      actions={
        s && (
          <>
            <label className="wk-check wk-small">
              <input type="checkbox" checked={s.enabled} onChange={(e) => setEnabled(e.target.checked)} /> AI on
            </label>
            <button className="wk-btn" onClick={() => setShowKey(true)}>
              <KeyRound size={14} /> API key
            </button>
          </>
        )
      }
    >
      {status.loading && !s && <Spinner label="Loading…" />}
      <ErrorNote error={status.error} />
      {s && !s.enabled && <EmptyState title="AI is turned off" text="Nothing is sent to Claude while AI is off." action={<button className="wk-btn primary" onClick={() => setEnabled(true)}>Turn AI on</button>} />}
      {s && s.enabled && !s.configured && <KeySetup status={s} onSaved={status.reload} />}
      {s && s.enabled && s.configured && <Assistant nonce={nonce} task={task} />}
      {showKey && s && (
        <Modal title="Anthropic API key" onClose={() => setShowKey(false)}>
          <KeySetup status={s} onSaved={() => { status.reload(); setShowKey(false); }} compact />
        </Modal>
      )}
    </WorkspaceShell>
  );
}

function KeySetup({ status, onSaved, compact }: { status: AiStatus; onSaved: () => void; compact?: boolean }) {
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const res = await invoke<{ error?: string }>('ai:saveKey', key);
    setBusy(false);
    if (res.error) return setError(res.error);
    setKey('');
    toast('API key saved securely');
    onSaved();
  };
  const remove = async () => {
    await invoke('ai:clearKey');
    toast('API key removed');
    onSaved();
  };

  const body = (
    <div className="wk-stack">
      {status.source === 'env' ? (
        <p className="wk-note">Using the key from the ANTHROPIC_API_KEY environment variable. Unset it to manage the key here instead.</p>
      ) : (
        <>
          <p className="wk-muted">
            The assistant uses your own Anthropic API account. Create a key in the Anthropic Console, then paste it here. It's stored encrypted in your macOS Keychain and only sent to Anthropic.
          </p>
          <div className="wk-row">
            <button className="wk-btn" onClick={() => browser().openUrl('https://console.anthropic.com/settings/keys')}>
              Open Anthropic Console <ExternalLink size={13} />
            </button>
          </div>
          <Field label="API key">
            <input className="wk-input" type="password" autoComplete="off" spellCheck={false} placeholder="sk-ant-…" value={key} onChange={(e) => { setKey(e.target.value); setError(null); }} onKeyDown={(e) => e.key === 'Enter' && key && save()} />
          </Field>
          {!status.encryptionAvailable && <p className="wk-error">Secure storage isn't available on this computer, so the key can't be saved here. Set ANTHROPIC_API_KEY instead.</p>}
          <ErrorNote error={error} />
          <div className="wk-row end">
            {status.source === 'saved' && <button className="wk-btn danger" onClick={remove}>Remove saved key</button>}
            <button className="wk-btn primary" disabled={!key || busy} onClick={save}>{busy ? 'Saving…' : 'Save key'}</button>
          </div>
        </>
      )}
    </div>
  );
  return compact ? body : <Card title="Connect Claude" className="ai-setup">{body}</Card>;
}

function Assistant({ nonce, task }: { nonce: number; task: AiTask }) {
  const [input, setInput] = useState('');
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [attached, setAttached] = useState<number[]>([]);
  const [confirmTab, setConfirmTab] = useState<TabInfo | null>(null);
  const [chat, setChat] = useState<ChatTurn[]>([]);
  const [output, setOutput] = useState('');
  const [result, setResult] = useState<AiResult | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const runningRef = useRef<string | null>(null);

  const refreshTabs = useCallback(() => {
    const open = browser().openTabs();
    setTabs(open);
    setAttached((a) => a.filter((id) => open.some((t) => t.id === id)));
  }, []);
  useEffect(refreshTabs, [nonce, refreshTabs]);

  useEffect(
    () =>
      onEvent<{ requestId: string; text: string }>('ai:event', (e) => {
        if (e.requestId === runningRef.current) setOutput((o) => o + e.text);
      }),
    [],
  );

  const spec = TASKS.find((t) => t.id === task)!;
  useEffect(() => {
    setResult(null);
    setOutput('');
  }, [task]);
  const toggleTab = (tab: TabInfo) => {
    if (attached.includes(tab.id)) setAttached(attached.filter((id) => id !== tab.id));
    else if (isSensitiveUrl(tab.url)) setConfirmTab(tab);
    else setAttached([...attached, tab.id]);
  };

  const run = async () => {
    if (running) return;
    const requestId = crypto.randomUUID();
    let pages;
    try {
      // Pages are read only now, when you press Run, and only the ones you attached.
      pages = await Promise.all(attached.map((id) => browser().readTab(id)));
    } catch (err) {
      setResult({ error: (err as Error).message });
      return;
    }
    runningRef.current = requestId;
    setRunning(requestId);
    setOutput('');
    setResult(null);
    const history = task === 'ask' ? chat : [];
    const question = input;
    const res = await invoke<AiResult>('ai:run', requestId, { task, input, pages, history });
    runningRef.current = null;
    setRunning(null);
    setResult(res);
    if (res.text != null) {
      setOutput(res.text);
      if (task === 'ask') {
        const attachedNote = pages.length ? `\n\n(attached: ${pages.map((p) => p.title || p.url).join(', ')})` : '';
        setChat([...chat, { role: 'user', text: question + attachedNote }, { role: 'assistant', text: res.text }]);
        setOutput('');
      }
      setInput('');
    }
  };
  const stop = () => running && invoke('ai:cancel', running);

  const csv = task === 'extract' && result?.text ? extractCsv(result.text) : null;
  const saveCsv = () => {
    if (!csv) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'extracted-data.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };

  const missingPages = spec.needsPages && attached.length < spec.needsPages;
  const canRun = !running && !missingPages && (input.trim() || attached.length > 0);

  return (
    <div className="ai-layout">
      <div className="wk-stack">

        {task === 'ask' && chat.length > 0 && (
          <Card title="Conversation" actions={<button className="wk-btn small ghost" onClick={() => setChat([])}>New chat</button>}>
            <div className="ai-chat">
              {chat.map((turn, i) => (
                <div key={i} className={`ai-turn ${turn.role}`}>
                  <div className="ai-bubble">{turn.text}</div>
                  {turn.role === 'assistant' && <button className="wk-btn small ghost" onClick={() => copyText(turn.text)}>Copy</button>}
                </div>
              ))}
            </div>
          </Card>
        )}

        <div className="ai-composer">
          <textarea
            className="wk-textarea"
            rows={task === 'code' ? 10 : 4}
            placeholder={spec.placeholder}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canRun && run()}
          />
          <div className="wk-row">
            <span className="wk-muted wk-small">
              {attached.length ? `${attached.length} tab${attached.length > 1 ? 's' : ''} attached` : 'No tabs attached'}
              {missingPages ? ` · attach at least ${spec.needsPages}` : ''} · ⌘↵ to run
            </span>
            <span className="wk-spacer" />
            {running ? (
              <button className="wk-btn" onClick={stop}>Stop</button>
            ) : (
              <button className="wk-btn primary" disabled={!canRun} onClick={run}>Run</button>
            )}
          </div>
        </div>

        {(running || output || result) && !(task === 'ask' && !running && !result?.error) && (
          <Card
            title={running ? 'Claude is working…' : result?.error ? 'Something went wrong' : 'Result'}
            actions={
              !running && result?.text && (
                <div className="wk-row">
                  {csv && <button className="wk-btn small" onClick={saveCsv}>Save CSV</button>}
                  {csv && <button className="wk-btn small" onClick={() => copyText(csv, 'CSV copied')}>Copy CSV</button>}
                  <button className="wk-btn small" onClick={() => copyText(result.text!)}>Copy</button>
                </div>
              )
            }
          >
            {running && !output && <Spinner label="Thinking…" />}
            {output && <div className="ai-output">{output}</div>}
            <ErrorNote error={result?.error} />
            {result?.truncated?.length ? <p className="wk-note">Only the first part of these long pages was read: {result.truncated.join(', ')}.</p> : null}
          </Card>
        )}
        {task === 'ask' && running && (
          <Card title="Claude is working…">{output ? <div className="ai-output">{output}</div> : <Spinner label="Thinking…" />}</Card>
        )}
        {task === 'ask' && result?.error && <ErrorNote error={result.error} />}
      </div>

      <aside className="wk-card ai-context">
        <header className="wk-card-head">
          <h2>Tabs Claude can read</h2>
          <button className="wk-btn small ghost" onClick={refreshTabs}>Refresh</button>
        </header>
        <p className="wk-muted wk-small">Nothing is read until you press Run, and only the tabs you tick.</p>
        {tabs.length === 0 ? (
          <p className="wk-note">Open some web pages in tabs to use them here.</p>
        ) : (
          <ul className="ai-tabs">
            {tabs.map((t) => (
              <li key={t.id}>
                <label className="wk-check">
                  <input type="checkbox" checked={attached.includes(t.id)} onChange={() => toggleTab(t)} />
                  <span className="ai-tab-text">
                    <b>{t.title}</b>
                    <small>{hostOf(t.url)}{!t.awake ? ' · asleep' : ''}{isSensitiveUrl(t.url) ? ' · private' : ''}</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </aside>

      {confirmTab && (
        <Modal
          title="Share a private page?"
          onClose={() => setConfirmTab(null)}
          footer={
            <>
              <button className="wk-btn" onClick={() => setConfirmTab(null)}>Cancel</button>
              <button className="wk-btn primary" onClick={() => { setAttached([...attached, confirmTab.id]); setConfirmTab(null); }}>Share this page</button>
            </>
          }
        >
          <p>
            <b>{confirmTab.title}</b> ({hostOf(confirmTab.url)}) looks like it may contain private information such as email, banking or account details.
          </p>
          <p className="wk-muted">If you attach it, its visible text is sent to Anthropic when you press Run. Passwords typed into fields are never included.</p>
        </Modal>
      )}
    </div>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
