import { shell, type BrowserWindow } from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import type { Db } from '../database/db';
import { createBusiness } from './business';
import { renderInvoiceHtml, pdfFileName } from './invoice-html';
import { savePdf } from './invoice-pdf';
import { renderProposalHtml } from './proposal-html';
import { BizError, fail, text } from './validate';

/** Main-process side of the Business workspace (channels biz:*). */
export function registerBusinessIpc(ipc: UiIpc, deps: { db: Db; parentWindow: () => BrowserWindow | null }): void {
  const biz = createBusiness(deps.db);
  // Only files this session exported can be revealed in Finder.
  const exported = new Set<string>();
  let exporting = false;

  // Validation errors reach the UI with their message; anything unexpected is logged and reported
  // generically so internals (SQL, paths) don't leak into the interface.
  const handle = (channel: string, fn: (...args: unknown[]) => unknown) =>
    ipc.handle(channel, async (...args: unknown[]) => {
      try {
        return await fn(...args);
      } catch (err) {
        if (err instanceof BizError) throw new Error(err.message);
        console.error(`[${channel}]`, err);
        throw new Error('Something went wrong. Please try again.');
      }
    });

  handle('biz:overview', () => biz.overview());

  handle('biz:getCompany', () => biz.company.get());
  handle('biz:setCompany', (input) => biz.company.set(input));

  handle('biz:listClients', () => biz.clients.list());
  handle('biz:getClient', (id) => biz.clientDetail(id));
  handle('biz:saveClient', (input) => biz.clients.save(input));
  handle('biz:deleteClient', (id) => biz.clients.remove(id));
  handle('biz:addClientLog', (clientId, entry) => biz.clients.addLog(clientId, entry));
  handle('biz:deleteClientLog', (entryId) => biz.clients.removeLog(entryId));

  handle('biz:listProjects', () => biz.projects.list());
  handle('biz:getProject', (id) => biz.projectDetail(id));
  handle('biz:saveProject', (input) => biz.projects.save(input, { defaultCurrency: biz.company.get().defaultCurrency }));
  handle('biz:projectDeleteImpact', (id) => biz.projects.impact(id));
  handle('biz:deleteProject', (id) => biz.projects.remove(id));

  handle('biz:listTasks', () => biz.tasks.list());
  handle('biz:getTask', (id) => biz.tasks.mustGet(id));
  handle('biz:saveTask', (input) => biz.tasks.save(input));
  handle('biz:setTaskDone', (id, done) => biz.tasks.setDone(id, done));
  handle('biz:deleteTask', (id) => biz.tasks.remove(id));

  handle('biz:listInvoices', () => biz.invoices.list());
  handle('biz:getInvoice', (id) => biz.invoices.mustGet(id));
  handle('biz:nextInvoiceNumber', () => biz.invoices.nextNumber(biz.company.get()));
  handle('biz:saveInvoice', (input) => biz.invoices.save(input, { company: biz.company.get() }));
  handle('biz:setInvoiceStatus', (id, status, date) => biz.invoices.setStatus(id, status, { date }));
  handle('biz:duplicateInvoice', (id) => biz.invoices.duplicate(id, { company: biz.company.get() }));
  handle('biz:deleteInvoice', (id) => biz.invoices.remove(id));
  handle('biz:invoiceTime', (id) => biz.time.forInvoice(id));

  /** One export at a time: the save dialog is modal and rendering uses a hidden window. */
  const exportPdf = async (html: string, fileName: string, title: string) => {
    if (exporting) fail('A PDF is already being exported.');
    exporting = true;
    try {
      const result = await savePdf({ html, fileName, parent: deps.parentWindow(), title });
      if (!result.cancelled) exported.add(result.path);
      return result;
    } finally {
      exporting = false;
    }
  };

  handle('biz:exportInvoicePdf', async (id) => {
    const invoice = biz.invoices.mustGet(id);
    const client = biz.clients.mustGet(invoice.clientId);
    const project = invoice.projectId ? biz.projects.get(invoice.projectId) : null;
    const html = renderInvoiceHtml({ invoice, client, project, company: biz.company.get() });
    return exportPdf(html, pdfFileName(invoice.number), 'Save invoice as PDF');
  });

  // Time tracking. The running timer is stored by its start time, so it survives restarts.
  const rates = () => biz.company.get();
  handle('biz:listTime', (range) => biz.time.list(range));
  handle('biz:unbilledTime', () => biz.time.unbilled());
  handle('biz:getTimer', () => biz.time.running());
  handle('biz:startTimer', (input) => biz.time.start(input, { company: rates() }));
  handle('biz:updateTimer', (input) => biz.time.updateRunning(input, { company: rates() }));
  handle('biz:stopTimer', () => biz.time.stop());
  handle('biz:discardTimer', () => biz.time.discard());
  handle('biz:saveTimeEntry', (input) => biz.time.save(input, { company: rates() }));
  handle('biz:deleteTimeEntry', (id) => biz.time.remove(id));
  handle('biz:unbillTimeEntry', (id) => biz.time.unbill(id));
  handle('biz:timeToInvoice', (input) => biz.timeToInvoice(input));

  // Proposals (quotes).
  handle('biz:listProposals', () => biz.proposals.list());
  handle('biz:getProposal', (id) => biz.proposals.mustGet(id));
  handle('biz:nextProposalNumber', () => biz.proposals.nextNumber(biz.company.get()));
  handle('biz:saveProposal', (input) => biz.proposals.save(input, { company: biz.company.get() }));
  handle('biz:setProposalStatus', (id, status, date) => biz.proposals.setStatus(id, status, { date }));
  handle('biz:duplicateProposal', (id) => biz.proposals.duplicate(id, { company: biz.company.get() }));
  handle('biz:deleteProposal', (id) => biz.proposals.remove(id));
  handle('biz:proposalToInvoice', (id) => biz.proposalToInvoice(id));
  handle('biz:exportProposalPdf', async (id) => {
    const proposal = biz.proposals.mustGet(id);
    const client = biz.clients.mustGet(proposal.clientId);
    const project = proposal.projectId ? biz.projects.get(proposal.projectId) : null;
    const html = renderProposalHtml({ proposal, client, project, company: biz.company.get() });
    return exportPdf(html, pdfFileName(proposal.number), 'Save proposal as PDF');
  });

  handle('biz:showInFolder', (filePath) => {
    const p = text(filePath, 'Path', 4096);
    if (!exported.has(p)) fail('That file is no longer available.');
    shell.showItemInFolder(p);
  });
}
