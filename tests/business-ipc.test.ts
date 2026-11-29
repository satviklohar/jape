import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from './helpers';

// Electron is replaced by fakes: no window is ever created by these tests.
const fake = vi.hoisted(() => ({
  windows: [] as { opts: any; url: string; destroyed: boolean }[],
  saveResult: { canceled: true, filePath: undefined as string | undefined },
  shown: [] as string[],
}));

vi.mock('electron', () => {
  class BrowserWindow {
    rec: { opts: any; url: string; destroyed: boolean };
    webContents = {
      setWindowOpenHandler: () => {},
      on: () => {},
      printToPDF: async () => Buffer.from('%PDF-1.4 fake'),
    };
    constructor(opts: any) {
      this.rec = { opts, url: '', destroyed: false };
      fake.windows.push(this.rec);
    }
    async loadURL(url: string) {
      this.rec.url = url;
    }
    isDestroyed() {
      return this.rec.destroyed;
    }
    destroy() {
      this.rec.destroyed = true;
    }
  }
  return {
    BrowserWindow,
    app: { getPath: () => os.tmpdir() },
    dialog: { showSaveDialog: async () => fake.saveResult },
    shell: { showItemInFolder: (p: string) => fake.shown.push(p) },
    session: { fromPartition: () => ({ webRequest: { onBeforeRequest: () => {} }, setPermissionRequestHandler: () => {} }) },
  };
});

const { registerBusinessIpc } = await import('../src/business/business-ipc');

function setup() {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
  const ipc = { handle: (channel: string, fn: any) => handlers.set(channel, fn), listen: () => {} };
  registerBusinessIpc(ipc, { db: memoryDb().db, parentWindow: () => null });
  const call = (channel: string, ...args: unknown[]) => {
    const fn = handlers.get(channel);
    if (!fn) throw new Error(`no handler ${channel}`);
    return fn(...args) as Promise<any>;
  };
  return { handlers, call };
}

beforeEach(() => {
  fake.windows.length = 0;
  fake.shown.length = 0;
  fake.saveResult = { canceled: true, filePath: undefined };
});

describe('business IPC', () => {
  it('registers only channels the preload lets through', () => {
    const { handlers } = setup();
    expect(handlers.size).toBeGreaterThan(20);
    for (const channel of handlers.keys()) expect(channel).toMatch(/^biz:[A-Za-z]+$/);
  });

  it('returns validation errors as plain messages and hides unexpected ones', async () => {
    const { call } = setup();
    await expect(call('biz:saveClient', { name: '' })).rejects.toThrow(/^Name is required\.$/);
    await expect(call('biz:getClient', 'x')).rejects.toThrow(/^Invalid client\.$/);
    const c = await call('biz:saveClient', { name: 'Ada' });
    expect(c.name).toBe('Ada');
    expect((await call('biz:overview')).counts.clients).toBe(1);
  });

  it('exports a PDF through a hidden, locked-down window, and handles cancel', async () => {
    const { call } = setup();
    const c = await call('biz:saveClient', { name: '<b>Ada</b>' });
    const inv = await call('biz:saveInvoice', { clientId: c.id, issueDate: '2026-11-01', dueDate: '2026-11-15', currency: 'USD', items: [{ description: 'Work', quantity: 1, unitPrice: 100 }] });

    expect(await call('biz:exportInvoicePdf', inv.id)).toEqual({ cancelled: true });
    expect(fake.windows).toHaveLength(0); // nothing rendered when the dialog is cancelled

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jape-biz-'));
    fake.saveResult = { canceled: false, filePath: path.join(dir, 'INV-0001') };
    const res = await call('biz:exportInvoicePdf', inv.id);
    expect(res).toEqual({ cancelled: false, path: path.join(dir, 'INV-0001.pdf') });
    expect(fs.readFileSync(res.path, 'utf8')).toContain('%PDF');

    const [win] = fake.windows;
    expect(win.opts.show).toBe(false);
    expect(win.opts.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false });
    expect(win.opts.webPreferences.preload).toBeUndefined();
    expect(win.url.startsWith('data:text/html')).toBe(true);
    expect(decodeURIComponent(win.url)).toContain('&lt;b&gt;Ada&lt;/b&gt;');
    expect(win.destroyed).toBe(true);

    await call('biz:showInFolder', res.path);
    expect(fake.shown).toEqual([res.path]);
    await expect(call('biz:showInFolder', '/etc/passwd')).rejects.toThrow(/no longer available/);
  });

  it('runs the timer and bills time through IPC', async () => {
    const { call } = setup();
    const c = await call('biz:saveClient', { name: 'Ada' });
    const p = await call('biz:saveProject', { name: 'Site', clientId: c.id, hourlyRate: 6000 });
    expect(await call('biz:getTimer')).toBeNull();
    const t = await call('biz:startTimer', { projectId: p.id, description: 'Build' });
    expect(t).toMatchObject({ running: true, hourlyRate: 6000 });
    await expect(call('biz:startTimer', {})).rejects.toThrow(/^A timer is already running/);
    expect((await call('biz:getTimer')).id).toBe(t.id);
    const stopped = await call('biz:stopTimer');
    expect(stopped.running).toBe(false);
    const e = await call('biz:saveTimeEntry', { date: '2026-11-20', seconds: 5400, projectId: p.id });
    expect((await call('biz:unbilledTime')).map((x: any) => x.id)).toContain(e.id);
    const inv = await call('biz:timeToInvoice', { clientId: c.id, entryIds: [e.id] });
    expect(inv.total).toBe(9000);
    expect((await call('biz:invoiceTime', inv.id)).map((x: any) => x.id)).toEqual([e.id]);
    await expect(call('biz:listTime', { from: 'x', to: 'y' })).rejects.toThrow(/^From must be a valid date/);
  });

  it('exports a proposal PDF the same locked-down way', async () => {
    const { call } = setup();
    const c = await call('biz:saveClient', { name: 'Ada' });
    const p = await call('biz:saveProposal', { clientId: c.id, title: '<i>Redesign</i>', issueDate: '2026-11-27', validUntil: '2026-12-27', currency: 'USD', items: [{ description: 'Work', quantity: 1, unitPrice: 100 }] });
    expect(p.number).toBe('QUO-0001');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jape-biz-'));
    fake.saveResult = { canceled: false, filePath: path.join(dir, 'QUO-0001.pdf') };
    const res = await call('biz:exportProposalPdf', p.id);
    expect(res).toEqual({ cancelled: false, path: path.join(dir, 'QUO-0001.pdf') });
    const [win] = fake.windows;
    expect(win.opts.webPreferences).toMatchObject({ sandbox: true, javascript: false });
    expect(decodeURIComponent(win.url)).toContain('&lt;i&gt;Redesign&lt;/i&gt;');
    expect(win.destroyed).toBe(true);
    await expect(call('biz:proposalToInvoice', p.id)).rejects.toThrow(/^Only an accepted proposal/);
    await call('biz:setProposalStatus', p.id, 'accepted');
    const inv = await call('biz:proposalToInvoice', p.id);
    expect(inv.proposalNumber).toBe('QUO-0001');
  });
});
