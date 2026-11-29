import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { browser, type WorkspaceProps } from '../bridge';
import { Briefcase, Building2, FileSignature, FolderKanban, LayoutDashboard, ListChecks, Receipt, Timer, Users, X } from 'lucide-react';
import { WorkspaceShell, type NavItem } from '../components';
import { DEFAULT_COMPANY, type Company, type TimeEntryRow } from '../../business/types';
import { api, errorMessage } from './api';
import { BizContext, type BizApi, type Editor, type TabId } from './shared';
import { OverviewTab } from './OverviewTab';
import { ClientsTab } from './ClientsTab';
import { ProjectsTab } from './ProjectsTab';
import { TasksTab } from './TasksTab';
import { InvoicesTab } from './InvoicesTab';
import { TimeTab } from './TimeTab';
import { ProposalsTab } from './ProposalsTab';
import { ProposalEditor } from './ProposalEditor';
import { TimerPill } from './TimerPill';
import { CompanyTab } from './CompanyTab';
import { ClientEditor } from './ClientEditor';
import { ProjectEditor } from './ProjectEditor';
import { TaskEditor } from './TaskEditor';
import { InvoiceEditor } from './InvoiceEditor';
import './business.css';

const TABS: NavItem<TabId>[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'clients', label: 'Clients', icon: Users },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'tasks', label: 'Tasks', icon: ListChecks },
  { id: 'time', label: 'Time', icon: Timer },
  { id: 'proposals', label: 'Proposals', icon: FileSignature },
  { id: 'invoices', label: 'Invoices', icon: Receipt },
  { id: 'company', label: 'Company', icon: Building2 },
];

const SUBTITLES: Record<TabId, string> = {
  overview: 'Clients, projects, time, proposals and invoices in one place. Everything stays on this computer.',
  clients: 'Leads, active clients and past clients, with follow-ups and a log of every conversation.',
  projects: 'Track work by client, deadline and budget.',
  tasks: 'Everything you need to do, across all projects.',
  time: 'Track hours with a timer or by hand, see your week, and turn billable time into invoices.',
  proposals: 'Quotes for new work: scope, timeline, pricing and terms. Export a PDF, then turn accepted ones into invoices.',
  invoices: 'Create invoices, track what you are owed, and export professional PDFs.',
  company: 'Your business details, printed on every invoice and proposal.',
};

export function BusinessWorkspace(props: WorkspaceProps) {
  const [tab, setTab] = useState<TabId>(props.section === 'projects' ? 'projects' : 'overview');
  const [version, setVersion] = useState(0);
  const [editors, setEditors] = useState<Editor[]>([]);
  const [company, setCompany] = useState<Company>(DEFAULT_COMPANY);
  const [companyLoaded, setCompanyLoaded] = useState(false);
  const [exportedPath, setExportedPath] = useState<string | null>(null);
  const [timer, setTimerState] = useState<TimeEntryRow | null>(null);
  const root = useRef<HTMLDivElement>(null);

  // The host keeps hidden workspaces mounted and still sends them new nonces; only react while
  // this workspace is the one on screen.
  const visible = () => !!root.current && !root.current.closest('[hidden]');

  // Opening from the sidebar: "Projects" shows the Projects tab; "Business" leaves the current
  // tab alone unless it was Projects (so the highlighted sidebar item matches what's shown).
  const opened = useRef(false);
  useEffect(() => {
    if (!visible()) return;
    if (props.section === 'projects') setTab('projects');
    else setTab((t) => (t === 'projects' ? 'overview' : t));
    if (opened.current) setVersion((v) => v + 1); // fresh data whenever the workspace is reopened
    opened.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.nonce]);

  useEffect(() => {
    if (visible()) browser().setSection(tab === 'projects' ? 'projects' : null);
  }, [tab, props.nonce]);

  useEffect(() => {
    api
      .getCompany()
      .then(setCompany)
      .catch((err) => browser().toast(`Couldn't load your business details: ${errorMessage(err)}`))
      .finally(() => setCompanyLoaded(true));
  }, []);

  // The running timer is stored by its start time, so it's still there after a restart. Reload it
  // whenever anything changes (another editor may have deleted its project, for example).
  useEffect(() => {
    let live = true;
    api
      .getTimer()
      .then((t) => live && setTimerState(t))
      .catch(() => {}); // the Time tab shows load errors; the indicator just stays hidden
    return () => {
      live = false;
    };
  }, [version]);

  const goTab = useCallback((t: TabId) => {
    setEditors([]);
    setTab(t);
  }, []);

  const ctx: BizApi = useMemo(
    () => ({
      version,
      changed: () => setVersion((v) => v + 1),
      open: (e) => setEditors((s) => [...s, e]),
      replace: (e) => setEditors((s) => [...s.slice(0, -1), e]),
      close: () => setEditors((s) => s.slice(0, -1)),
      goTab,
      company,
      companyLoaded,
      setCompany,
      exported: setExportedPath,
      timer,
      setTimer: (t) => {
        setTimerState(t);
        setVersion((v) => v + 1);
      },
    }),
    [version, goTab, company, companyLoaded, timer],
  );

  return (
    <BizContext.Provider value={ctx}>
      <div ref={root} className="biz">
        <WorkspaceShell
          name="Business"
          icon={Briefcase}
          nav={TABS}
          value={tab}
          onChange={setTab}
          description={SUBTITLES[tab]}
          actions={tab !== 'overview' && timer ? <TimerPill /> : undefined}
          railFooter="Stored only on this computer."
        >
          {tab === 'overview' && <OverviewTab />}
          {tab === 'clients' && <ClientsTab />}
          {tab === 'projects' && <ProjectsTab />}
          {tab === 'tasks' && <TasksTab />}
          {tab === 'time' && <TimeTab />}
          {tab === 'proposals' && <ProposalsTab />}
          {tab === 'invoices' && <InvoicesTab />}
          {tab === 'company' && <CompanyTab />}
        </WorkspaceShell>

        {/* Every open editor stays mounted (lower ones hidden) so going back keeps unsaved edits. */}
        {editors.map((e, i) => {
          const active = i === editors.length - 1;
          return (
            <div key={`${i}:${e.kind}:${e.id ?? 'new'}`} hidden={!active}>
              {e.kind === 'client' && <ClientEditor editor={e} active={active} />}
              {e.kind === 'project' && <ProjectEditor editor={e} active={active} />}
              {e.kind === 'task' && <TaskEditor editor={e} active={active} />}
              {e.kind === 'invoice' && <InvoiceEditor editor={e} active={active} />}
              {e.kind === 'proposal' && <ProposalEditor editor={e} active={active} />}
            </div>
          );
        })}

        {exportedPath && (
          <div className="biz-export-bar" role="status">
            <span>
              Saved <strong>{exportedPath.split(/[\\/]/).pop()}</strong>
            </span>
            <button
              className="wk-btn small"
              onClick={() => api.showInFolder(exportedPath).catch((err) => browser().toast(errorMessage(err)))}
            >
              Show in Finder
            </button>
            <button className="wk-btn ghost icon" aria-label="Dismiss" onClick={() => setExportedPath(null)}>
              <X size={14} />
            </button>
          </div>
        )}
      </div>
    </BizContext.Provider>
  );
}
