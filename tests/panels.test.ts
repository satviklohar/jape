import { describe, expect, it } from 'vitest';
import {
  MAX_PANELS,
  PANEL_SUGGESTIONS,
  addPanel,
  cleanPanelName,
  faviconUrl,
  movedIds,
  normalizePanelUrl,
  removePanel,
  reorderPanels,
  sanitizePanels,
  updatePanel,
  type WebPanel,
} from '../src/panels/panels-logic';
import { PANELS_KEY, createPanelsStore } from '../src/panels/panels-ipc';
import { memoryDb } from './helpers';

const three: WebPanel[] = [
  { id: 'a', name: 'WhatsApp', url: 'https://web.whatsapp.com/' },
  { id: 'b', name: 'Slack', url: 'https://app.slack.com/' },
  { id: 'c', name: 'Claude', url: 'https://claude.ai/' },
];

describe('panel URLs', () => {
  it('accepts web addresses, adding https:// when missing', () => {
    expect(normalizePanelUrl('web.whatsapp.com')).toBe('https://web.whatsapp.com/');
    expect(normalizePanelUrl('  https://Claude.ai/new  ')).toBe('https://claude.ai/new');
    expect(normalizePanelUrl('http://localhost:3000')).toBe('http://localhost:3000/');
  });

  it('rejects anything that is not an http(s) page', () => {
    for (const bad of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', 'chrome://settings', 'ftp://x.com', 'https://user:pw@x.com', 'hello', 'https://' + 'a'.repeat(3000) + '.com']) {
      expect(() => normalizePanelUrl(bad), bad).toThrow();
    }
  });
});

describe('panel names', () => {
  it('trims, collapses spaces and falls back to the host', () => {
    expect(cleanPanelName('  My   Slack ', 'https://app.slack.com/')).toBe('My Slack');
    expect(cleanPanelName('', 'https://www.notion.so/')).toBe('notion.so');
    expect(cleanPanelName('a\u0000b', 'https://x.com/')).toBe('ab');
  });

  it('allows at most 40 characters', () => {
    expect(cleanPanelName('x'.repeat(40), 'https://x.com/')).toHaveLength(40);
    expect(() => cleanPanelName('x'.repeat(41), 'https://x.com/')).toThrow(/40 characters/);
  });
});

describe('editing the list', () => {
  it('adds panels, refusing duplicates and more than 12', () => {
    const one = addPanel([], { name: 'Gmail', url: 'mail.google.com' }, 'g1');
    expect(one).toEqual([{ id: 'g1', name: 'Gmail', url: 'https://mail.google.com/' }]);
    expect(() => addPanel(one, { name: 'Mail', url: 'https://mail.google.com/' }, 'g2')).toThrow(/Gmail is already pinned/);
    expect(() => addPanel(one, { url: 'javascript:alert(1)' }, 'g3')).toThrow();
    expect(() => addPanel(one, { url: 'x.com' }, 'bad id!')).toThrow();
    let full: WebPanel[] = [];
    for (let i = 0; i < MAX_PANELS; i++) full = addPanel(full, { url: `https://site${i}.com` }, `p${i}`);
    expect(full).toHaveLength(12);
    expect(() => addPanel(full, { url: 'https://one-more.com' }, 'p99')).toThrow(/up to 12/);
  });

  it('updates names and URLs with the same checks', () => {
    const next = updatePanel(three, 'b', { name: 'Work Slack' });
    expect(next[1]).toEqual({ id: 'b', name: 'Work Slack', url: 'https://app.slack.com/' });
    expect(three[1].name).toBe('Slack'); // not mutated
    expect(updatePanel(three, 'c', { url: 'claude.ai/new' })[2].url).toBe('https://claude.ai/new');
    expect(() => updatePanel(three, 'c', { url: 'https://app.slack.com/' })).toThrow(/Slack is already pinned/);
    expect(() => updatePanel(three, 'zzz', { name: 'x' })).toThrow(/no longer exists/);
    expect(() => updatePanel(three, 'a', { name: 'n'.repeat(41) })).toThrow();
  });

  it('removes and reorders', () => {
    expect(removePanel(three, 'b').map((p) => p.id)).toEqual(['a', 'c']);
    expect(removePanel(three, 'nope')).toHaveLength(3);
    expect(reorderPanels(three, ['c', 'a', 'b']).map((p) => p.id)).toEqual(['c', 'a', 'b']);
    for (const bad of [['a', 'b'], ['a', 'a', 'b'], ['a', 'b', 'x'], 'abc', null]) expect(() => reorderPanels(three, bad)).toThrow();
    expect(movedIds(three, 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(movedIds(three, 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(movedIds(three, 'b', 1)).toEqual(['a', 'c', 'b']);
  });

  it('sanitizes a stored list', () => {
    const raw = [
      ...three,
      { id: 'a', name: 'dup id', url: 'https://dup.com' },
      { id: 'j', name: 'js', url: 'javascript:alert(1)' },
      { id: 'n', name: 'n'.repeat(80), url: 'https://long.com' },
      'junk',
      null,
    ];
    expect(sanitizePanels(raw)).toEqual(three);
    expect(sanitizePanels({})).toEqual([]);
  });

  it('has valid suggestions and favicon URLs', () => {
    for (const s of PANEL_SUGGESTIONS) expect(normalizePanelUrl(s.url)).toBe(s.url);
    expect(PANEL_SUGGESTIONS.length).toBeLessThanOrEqual(MAX_PANELS);
    expect(faviconUrl('https://web.whatsapp.com/')).toBe('https://www.google.com/s2/favicons?domain=web.whatsapp.com&sz=64');
  });
});

describe('panels store (kv)', () => {
  it('persists every change', () => {
    const { kv } = memoryDb();
    let n = 0;
    const store = createPanelsStore(kv, () => `id${++n}`);
    expect(store.list()).toEqual([]);
    store.add({ name: 'Claude', url: 'https://claude.ai' });
    store.add({ name: 'Notion', url: 'notion.so' });
    store.reorder(['id2', 'id1']);
    store.update('id1', { name: 'Claude AI' });
    expect(createPanelsStore(kv).list()).toEqual([
      { id: 'id2', name: 'Notion', url: 'https://notion.so/' },
      { id: 'id1', name: 'Claude AI', url: 'https://claude.ai/' },
    ]);
    expect(store.remove('id2')).toHaveLength(1);
    expect(kv.get(PANELS_KEY, [])).toHaveLength(1);
  });
});
