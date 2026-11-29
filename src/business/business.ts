import type { Db } from '../database/db';
import { createKeyValueStore } from '../database/kv';
import { atomic } from './atomic';
import { createClientsStore } from './clients-store';
import { createCompanyStore } from './company-store';
import { addDays, today } from './dates';
import { createInvoicesStore } from './invoices-store';
import { buildOverview } from './overview';
import { createProjectsStore } from './projects-store';
import { createProposalsStore } from './proposals-store';
import { createTasksStore } from './tasks-store';
import { ROUNDING_MINUTES, timeInvoiceItems, timeInvoiceNote } from './time-math';
import { createTimeStore } from './time-store';
import type { ClientDetail, InvoiceRow, Overview, ProjectDetail } from './types';
import { decimal, fail, id, oneOf, record } from './validate';

/** Most time entries billed in one go. */
export const MAX_BILL_ENTRIES = 1000;

/** All Business stores over one database, plus the views and conversions that combine them. */
export function createBusiness(db: Db) {
  const company = createCompanyStore(createKeyValueStore(db));
  const clients = createClientsStore(db);
  const projects = createProjectsStore(db);
  const tasks = createTasksStore(db);
  const invoices = createInvoicesStore(db);
  const time = createTimeStore(db);
  const proposals = createProposalsStore(db);
  return {
    company,
    clients,
    projects,
    tasks,
    invoices,
    time,
    proposals,
    overview: (on = today()): Overview =>
      buildOverview({
        clients: clients.list(),
        projects: projects.list(),
        tasks: tasks.list(),
        invoices: invoices.list(),
        proposals: proposals.list(),
        timer: time.running(),
        time: time.summary(on),
        hasCompany: !!company.get().name,
        today: on,
      }),
    clientDetail(clientId: unknown): ClientDetail {
      const client = clients.mustGet(clientId);
      return { client, log: clients.log(client.id), projects: projects.forClient(client.id), invoices: invoices.forClient(client.id), proposals: proposals.forClient(client.id) };
    },
    projectDetail(projectId: unknown): ProjectDetail {
      const project = projects.mustGet(projectId);
      return { project, tasks: tasks.forProject(project.id), invoices: invoices.forProject(project.id), proposals: proposals.forProject(project.id) };
    },

    /**
     * Bills finished, billable, unbilled time for one client: creates a draft invoice with one line
     * per project (and rate) or per entry, and marks the entries as billed on it — all or nothing.
     */
    timeToInvoice(input: unknown, opts: { on?: string; now?: number } = {}): InvoiceRow {
      const t = record(input);
      const client = clients.mustGet(t.clientId);
      if (!Array.isArray(t.entryIds) || t.entryIds.length === 0) fail('Select the time you want to bill.');
      if (t.entryIds.length > MAX_BILL_ENTRIES) fail(`Bill at most ${MAX_BILL_ENTRIES} entries at a time.`);
      const ids = [...new Set(t.entryIds.map((e) => id(e, 'time entry')))];
      const groupBy = oneOf(t.groupBy, ['project', 'entry'] as const, 'Grouping', 'project');
      const roundTo = Number(t.roundTo ?? 0);
      if (!(ROUNDING_MINUTES as readonly number[]).includes(roundTo)) fail('Pick a rounding option from the list.');
      const taxRate = decimal(t.taxRate ?? 0, 'Tax %', { min: 0, max: 100 });

      const entries = ids.map((e) => time.mustGet(e));
      for (const e of entries) {
        if (e.running) fail('Stop the running timer before billing its time.');
        if (!e.billable) fail('Only billable time can be invoiced. Mark the entry as billable first.');
        if (e.invoiceId != null) fail(`Some of this time is already billed on ${e.invoiceNumber ?? 'another invoice'}.`);
        if (e.clientId !== client.id) fail(`Every entry must be for a project of ${client.name}.`);
      }
      const currencies = new Set(entries.map((e) => e.currency));
      if (currencies.size > 1) fail(`The selected time is in different currencies (${[...currencies].join(', ')}). Bill each currency on its own invoice.`);
      if (groupBy === 'entry' && entries.length > 100) fail('An invoice can have at most 100 lines. Group the time by project instead.');

      const items = timeInvoiceItems(entries, { groupBy, roundTo, taxRate });
      const projectIds = new Set(entries.map((e) => e.projectId));
      const c = company.get();
      const on = opts.on ?? today();
      const now = opts.now ?? Date.now();
      return atomic(db, () => {
        const invoice = invoices.save(
          {
            clientId: client.id,
            projectId: projectIds.size === 1 ? [...projectIds][0] : null,
            issueDate: on,
            dueDate: addDays(on, c.defaultDueDays),
            currency: [...currencies][0],
            items,
            notes: timeInvoiceNote(entries),
            terms: c.paymentTerms,
          },
          { company: c, now },
        );
        time.markBilled(ids, invoice.id, now);
        return invoices.mustGet(invoice.id);
      });
    },

    /** Turns an accepted proposal into a draft invoice with the same client, project, currency and pricing. */
    proposalToInvoice(proposalId: unknown, opts: { on?: string; now?: number } = {}): InvoiceRow {
      const p = proposals.mustGet(proposalId);
      if (p.status !== 'accepted') fail(`Only an accepted proposal can become an invoice. Mark ${p.number} as accepted first.`);
      if (p.invoiceId != null) fail(`${p.number} has already been turned into ${p.invoiceNumber ?? 'an invoice'}.`);
      const c = company.get();
      const on = opts.on ?? today();
      const now = opts.now ?? Date.now();
      return atomic(db, () => {
        const invoice = invoices.save(
          {
            clientId: p.clientId,
            projectId: p.projectId,
            issueDate: on,
            dueDate: addDays(on, c.defaultDueDays),
            currency: p.currency,
            items: p.items,
            discountType: p.discountType,
            discountValue: p.discountValue,
            notes: `Based on proposal ${p.number}: ${p.title}`.slice(0, 5000),
            terms: c.paymentTerms,
          },
          { company: c, now },
        );
        proposals.linkInvoice(p.id, invoice.id, now);
        return invoices.mustGet(invoice.id);
      });
    },
  };
}
export type Business = ReturnType<typeof createBusiness>;
