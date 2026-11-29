import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, ...a: unknown[]) => unknown>(),
  opened: [] as string[],
  trashed: [] as string[],
}));
vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: (e: unknown, ...a: unknown[]) => unknown) => electron.handlers.set(c, fn), on: () => {} },
  shell: {
    openPath: (p: string) => electron.opened.push(p),
    showItemInFolder: () => {},
    trashItem: async (p: string) => void electron.trashed.push(p),
  },
}));

import { assessDownload } from '../src/security/download-risk';
import { createDownloadManager, downloadHost } from '../src/downloads/download-manager';
import { onDownloadWarned } from '../src/security/download-events';
import { quarantineValue } from '../src/security/download-quarantine';
import { createSettingsStore } from '../src/settings/settings';
import { memoryDb } from './helpers';

describe('which downloads are risky', () => {
  it('flags apps, installers and scripts by extension, in any case', () => {
    const risky = ['Setup.dmg', 'x.PKG', 'a.mpkg', 'Thing.app.zip', 'run.command', 't.tool', 'i.sh', 'b.bash', 'z.zsh', 'p.py', 'r.rb', 'p.pl', 'j.jar', 's.scpt', 's.applescript', 'w.workflow', 't.terminal', 'p.mobileconfig', 'v.exe', 'm.msi', 'b.bat', 'c.cmd', 'p.ps1', 'v.vbs', 's.scr', 'c.com', 'a.apk', 'd.deb', 'r.rpm', 'ODD.Sh'];
    for (const f of risky) expect(assessDownload(f), f).not.toBeNull();
    expect(assessDownload('Setup.dmg')!.kind).toBe('mac-app');
    expect(assessDownload('a.pkg')!.kind).toBe('installer');
    expect(assessDownload('install.SH')!.kind).toBe('script');
    expect(assessDownload('vpn.mobileconfig')!.kind).toBe('profile');
    expect(assessDownload('Thing.app.zip')!.kind).toBe('mac-app');
  });

  it('leaves documents, media and plain archives alone', () => {
    for (const f of ['report.pdf', 'photo.JPG', 'song.mp3', 'notes.txt', 'data.csv', 'archive.zip', 'site.html', 'app.min.js', 'README', '', 'shell.pdf', 'dmg']) expect(assessDownload(f), f).toBeNull();
  });

  it('catches disguised double extensions and hidden characters', () => {
    expect(assessDownload('invoice.pdf.exe')).toMatchObject({ kind: 'disguised' });
    expect(assessDownload('Invoice.PDF.Exe')).toMatchObject({ kind: 'disguised' });
    expect(assessDownload('photo.jpg.app.zip')!.kind).toBe('mac-app');
    expect(assessDownload('setup.exe. ')!.kind).toBe('windows'); // trailing dot/space
    expect(assessDownload('invoice‮fdp.exe')).toMatchObject({ kind: 'hidden-characters' });
    expect(assessDownload('report‮fdp.zip')).toMatchObject({ kind: 'hidden-characters' });
    expect(assessDownload('/evil/path/x.sh')!.kind).toBe('script');
  });

  it('uses the MIME type when the name says nothing', () => {
    expect(assessDownload('download', 'application/x-apple-diskimage')!.kind).toBe('mac-app');
    expect(assessDownload('file', 'Application/X-MSDownload; charset=binary')!.kind).toBe('windows');
    expect(assessDownload('file', 'application/vnd.android.package-archive')!.kind).toBe('android');
    expect(assessDownload('file', 'text/x-shellscript')!.kind).toBe('script');
    expect(assessDownload('file', 'application/octet-stream')).toBeNull();
    expect(assessDownload('file.pdf', 'application/pdf')).toBeNull();
  });
});

class FakeItem extends EventEmitter {
  savePath = '';
  received = 0;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted' = 'progressing';
  paused = false;
  log: string[] = [];
  constructor(
    private name: string,
    private mime = '',
    private url = 'https://downloads.example.com/files/x',
    private total = 1234,
  ) {
    super();
  }
  getFilename = () => this.name;
  getMimeType = () => this.mime;
  getURL = () => this.url;
  getURLChain = () => [this.url];
  setSavePath = (p: string) => void (this.savePath = p);
  getSavePath = () => this.savePath;
  getReceivedBytes = () => this.received;
  getTotalBytes = () => this.total;
  getState = () => this.state;
  isPaused = () => this.paused;
  pause = () => {
    this.paused = true;
    this.log.push('pause');
  };
  resume = () => {
    this.paused = false;
    this.log.push('resume');
  };
  cancel = () => {
    this.log.push('cancel');
    this.state = 'cancelled';
    this.emit('done', {}, 'cancelled');
  };
  progress(bytes: number) {
    this.received = bytes;
    this.emit('updated', {}, 'progressing');
  }
  finish() {
    this.state = 'completed';
    this.emit('done', {}, 'completed');
  }
}

function setUp(downloadWarnings = true) {
  electron.handlers.clear();
  const { kv } = memoryDb();
  const settings = createSettingsStore(kv);
  settings.update({ downloadWarnings });
  const sent: [string, any][] = [];
  const ui = { send: (c: string, p: unknown) => sent.push([c, p]) };
  const quarantined: string[] = [];
  const m = createDownloadManager({ downloadsDir: () => '/Users/me/Downloads', ui: () => ui as never, settings, quarantine: (f) => quarantined.push(f), exists: () => true });
  // IPC as the UI would call it (the sender must be Jape's UI).
  const call = (c: string, ...a: unknown[]) => electron.handlers.get(c)!({ sender: ui }, ...a);
  return { m, sent, call, quarantined, settings, ui };
}

describe('download manager warnings', () => {
  let warned = 0;
  onDownloadWarned(() => warned++);

  beforeEach(() => {
    warned = 0;
    electron.opened.length = 0;
    electron.trashed.length = 0;
  });

  it('pauses risky downloads right after the save path is set and asks the UI', () => {
    const { m, sent, call } = setUp();
    const item = new FakeItem('Setup.dmg', 'application/x-apple-diskimage', 'https://get.example.org/Setup.dmg');
    m.track(item as never);
    expect(item.savePath).toBe('/Users/me/Downloads/Setup.dmg');
    expect(item.log).toEqual(['pause']);
    const warning = sent.find(([c]) => c === 'sec:downloadWarning')![1];
    expect(warning).toMatchObject({ id: 1, filename: 'Setup.dmg', host: 'get.example.org', size: 1234, kind: 'mac-app' });
    expect(typeof warning.reason).toBe('string');
    expect(warned).toBe(1);
    expect(call('sec:pendingDownloads')).toEqual([warning]);

    // The legacy downloads panel still gets progress, marked as waiting.
    const legacy = sent.filter(([c]) => c === 'download').map(([, p]) => p);
    expect(legacy[0]).toMatchObject({ id: 1, filename: 'Setup.dmg', state: 'progressing', awaitingDecision: true });
  });

  it('never resumes on its own and re-pauses if Chromium ignored the pause', () => {
    const { m } = setUp();
    const item = new FakeItem('tool.sh');
    m.track(item as never);
    item.paused = false; // the early pause didn't stick
    item.progress(100);
    expect(item.paused).toBe(true);
    expect(item.log).not.toContain('resume');
  });

  it('Keep resumes, Discard cancels, and the question is answered once', () => {
    const { m, sent, call } = setUp();
    const keep = new FakeItem('a.pkg');
    const drop = new FakeItem('b.exe');
    m.track(keep as never);
    m.track(drop as never);
    expect(call('sec:downloadDecision', 1, 'maybe')).toEqual({ ok: false });
    expect(call('sec:downloadDecision', 1, 'keep')).toEqual({ ok: true });
    expect(keep.log).toEqual(['pause', 'resume']);
    expect(call('sec:downloadDecision', 1, 'discard')).toEqual({ ok: false }); // already answered
    expect(call('sec:downloadDecision', 2, 'discard')).toEqual({ ok: true });
    expect(drop.log).toEqual(['pause', 'cancel']);
    expect(drop.state).toBe('cancelled');
    expect(sent.filter(([c]) => c === 'sec:downloadWarningDone').map(([, p]) => p)).toEqual([
      { id: 1, outcome: 'keep' },
      { id: 2, outcome: 'discard' },
    ]);
    expect(call('sec:pendingDownloads')).toEqual([]);
    expect(call('sec:downloadDecision', 99, 'keep')).toEqual({ ok: false });
  });

  it('only answers Jape\'s own UI', () => {
    const { m } = setUp();
    m.track(new FakeItem('a.dmg') as never);
    expect(electron.handlers.get('sec:downloadDecision')!({ sender: {} }, 1, 'keep')).toBeUndefined();
  });

  it('a held file that finished anyway stays unopenable until answered, and Discard trashes it', () => {
    const { m, call, quarantined } = setUp();
    const item = new FakeItem('tiny.command');
    m.track(item as never);
    item.finish();
    expect(quarantined).toEqual(['/Users/me/Downloads/tiny.command']);
    m.action(1, 'open');
    expect(electron.opened).toEqual([]);
    expect(call('sec:pendingDownloads')).toHaveLength(1);
    expect(call('sec:downloadDecision', 1, 'discard')).toEqual({ ok: true });
    expect(electron.trashed).toEqual(['/Users/me/Downloads/tiny.command']);
  });

  it('cancelling from the downloads panel ends the question', () => {
    const { m, sent, call } = setUp();
    m.track(new FakeItem('x.jar') as never);
    m.action(1, 'cancel');
    expect(call('sec:pendingDownloads')).toEqual([]);
    expect(sent.some(([c, p]) => c === 'sec:downloadWarningDone' && p.id === 1 && p.outcome === 'cancelled')).toBe(true);
  });

  it('saves ordinary files without asking, and nothing when warnings are off', () => {
    const { m, sent, quarantined } = setUp();
    const pdf = new FakeItem('report.pdf', 'application/pdf');
    m.track(pdf as never);
    expect(pdf.log).toEqual([]);
    pdf.finish();
    expect(quarantined).toEqual(['/Users/me/Downloads/report.pdf']);
    m.action(1, 'open');
    expect(electron.opened).toEqual(['/Users/me/Downloads/report.pdf']);
    expect(sent.some(([c]) => c === 'sec:downloadWarning')).toBe(false);

    const off = setUp(false);
    const dmg = new FakeItem('Setup.dmg');
    off.m.track(dmg as never);
    expect(dmg.log).toEqual([]);
    expect(warned).toBe(0);
  });

  it('names where a file comes from', () => {
    expect(downloadHost({ getURL: () => 'https://cdn.example.com/a.dmg' })).toBe('cdn.example.com');
    expect(downloadHost({ getURL: () => 'blob:https://app.example.com/0b3c-11' })).toBe('app.example.com');
    expect(downloadHost({ getURL: () => 'data:application/octet-stream;base64,AAAA' })).toBe('');
    expect(downloadHost({ getURL: () => 'https://final.example/x', getURLChain: () => ['https://link.example/x', 'https://final.example/x'] })).toBe('link.example');
  });

  it('builds a macOS quarantine value', () => {
    expect(quarantineValue(0x5f000000 * 1000)).toMatch(/^0081;5f000000;Jape;[0-9A-F-]{36}$/);
  });
});
