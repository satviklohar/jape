// Typed calls to the main-process Business handlers (src/business/business-ipc.ts).

import { invoke } from '../bridge';
import type {
  ClientDetail,
  ClientLogEntry,
  ClientRow,
  Company,
  ExportResult,
  InvoiceRow,
  InvoiceStatus,
  Overview,
  ProjectDetail,
  ProjectRow,
  ProposalRow,
  ProposalStatus,
  TaskRow,
  TimeEntryRow,
} from '../../business/types';

/** Electron wraps handler errors as "Error invoking remote method 'biz:x': Error: <message>". */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Something went wrong.');
  return raw.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^(Biz)?Error:\s*/, '');
}

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return await invoke<T>(channel, ...args);
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

export const api = {
  overview: () => call<Overview>('biz:overview'),

  getCompany: () => call<Company>('biz:getCompany'),
  setCompany: (company: Company) => call<Company>('biz:setCompany', company),

  listClients: () => call<ClientRow[]>('biz:listClients'),
  getClient: (id: number) => call<ClientDetail>('biz:getClient', id),
  saveClient: (input: Record<string, unknown>) => call<ClientRow>('biz:saveClient', input),
  deleteClient: (id: number) => call<{ unlinkedProjects: number }>('biz:deleteClient', id),
  addClientLog: (clientId: number, entry: { date: string; kind: string; text: string }) => call<ClientLogEntry[]>('biz:addClientLog', clientId, entry),
  deleteClientLog: (entryId: number) => call<void>('biz:deleteClientLog', entryId),

  listProjects: () => call<ProjectRow[]>('biz:listProjects'),
  getProject: (id: number) => call<ProjectDetail>('biz:getProject', id),
  saveProject: (input: Record<string, unknown>) => call<ProjectRow>('biz:saveProject', input),
  deleteProject: (id: number) => call<{ deletedTasks: number; unlinkedInvoices: number }>('biz:deleteProject', id),

  listTasks: () => call<TaskRow[]>('biz:listTasks'),
  getTask: (id: number) => call<TaskRow>('biz:getTask', id),
  saveTask: (input: Record<string, unknown>) => call<TaskRow>('biz:saveTask', input),
  setTaskDone: (id: number, done: boolean) => call<TaskRow>('biz:setTaskDone', id, done),
  deleteTask: (id: number) => call<void>('biz:deleteTask', id),

  listInvoices: () => call<InvoiceRow[]>('biz:listInvoices'),
  getInvoice: (id: number) => call<InvoiceRow>('biz:getInvoice', id),
  nextInvoiceNumber: () => call<{ number: string; seq: number }>('biz:nextInvoiceNumber'),
  saveInvoice: (input: Record<string, unknown>) => call<InvoiceRow>('biz:saveInvoice', input),
  setInvoiceStatus: (id: number, status: InvoiceStatus) => call<InvoiceRow>('biz:setInvoiceStatus', id, status),
  duplicateInvoice: (id: number) => call<InvoiceRow>('biz:duplicateInvoice', id),
  deleteInvoice: (id: number) => call<void>('biz:deleteInvoice', id),
  exportInvoicePdf: (id: number) => call<ExportResult>('biz:exportInvoicePdf', id),
  invoiceTime: (id: number) => call<TimeEntryRow[]>('biz:invoiceTime', id),
  showInFolder: (path: string) => call<void>('biz:showInFolder', path),

  listTime: (range: { from: string; to: string }) => call<TimeEntryRow[]>('biz:listTime', range),
  unbilledTime: () => call<TimeEntryRow[]>('biz:unbilledTime'),
  getTimer: () => call<TimeEntryRow | null>('biz:getTimer'),
  startTimer: (input: Record<string, unknown>) => call<TimeEntryRow>('biz:startTimer', input),
  updateTimer: (input: Record<string, unknown>) => call<TimeEntryRow>('biz:updateTimer', input),
  stopTimer: () => call<TimeEntryRow>('biz:stopTimer'),
  discardTimer: () => call<void>('biz:discardTimer'),
  saveTimeEntry: (input: Record<string, unknown>) => call<TimeEntryRow>('biz:saveTimeEntry', input),
  deleteTimeEntry: (id: number) => call<void>('biz:deleteTimeEntry', id),
  unbillTimeEntry: (id: number) => call<TimeEntryRow>('biz:unbillTimeEntry', id),
  timeToInvoice: (input: { clientId: number; entryIds: number[]; groupBy: 'project' | 'entry'; roundTo: number; taxRate: number }) => call<InvoiceRow>('biz:timeToInvoice', input),

  listProposals: () => call<ProposalRow[]>('biz:listProposals'),
  getProposal: (id: number) => call<ProposalRow>('biz:getProposal', id),
  nextProposalNumber: () => call<{ number: string; seq: number }>('biz:nextProposalNumber'),
  saveProposal: (input: Record<string, unknown>) => call<ProposalRow>('biz:saveProposal', input),
  setProposalStatus: (id: number, status: ProposalStatus) => call<ProposalRow>('biz:setProposalStatus', id, status),
  duplicateProposal: (id: number) => call<ProposalRow>('biz:duplicateProposal', id),
  deleteProposal: (id: number) => call<void>('biz:deleteProposal', id),
  proposalToInvoice: (id: number) => call<InvoiceRow>('biz:proposalToInvoice', id),
  exportProposalPdf: (id: number) => call<ExportResult>('biz:exportProposalPdf', id),
};
