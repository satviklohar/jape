import { describe, expect, it } from 'vitest';
import { cleanSession, cleanSpaces, createSessionStore, DEFAULT_SPACE, MAX_SPACES } from '../src/tabs/session-store';
import { memoryDb } from './helpers';

describe('spaces', () => {
  it('always has the default space, even with nothing saved', () => {
    expect(cleanSpaces(null)).toEqual({ spaces: [DEFAULT_SPACE], active: 'default' });
    expect(cleanSpaces({ spaces: 'nope', active: 'x' })).toEqual({ spaces: [DEFAULT_SPACE], active: 'default' });
  });

  it('validates ids, names, colours and linked identities', () => {
    const { spaces, active } = cleanSpaces({
      spaces: [
        { id: 'default', name: '  Home  ', color: 'teal', identity: null },
        { id: 'work12345', name: 'Work', color: 'blue', identity: 'client0001' },
        { id: 'work12345', name: 'Duplicate', color: 'green' },
        { id: 'BAD ID!', name: 'Bad' },
        { id: 'short', name: 'Too short' },
        { id: 'noname001', name: '   ' },
        { id: 'colorless1', name: 'X'.repeat(80), color: 'chartreuse', identity: '../etc' },
      ],
      active: 'work12345',
    });
    expect(spaces).toEqual([
      { id: 'default', name: 'Home', color: 'teal', identity: null },
      { id: 'work12345', name: 'Work', color: 'blue', identity: 'client0001' },
      { id: 'colorless1', name: 'X'.repeat(40), color: 'blue', identity: null },
    ]);
    expect(active).toBe('work12345');
  });

  it('adds the default space if it is missing, keeps order, and falls back to it as active', () => {
    const { spaces, active } = cleanSpaces({ spaces: [{ id: 'work12345', name: 'Work', color: 'blue' }], active: 'gone00000' });
    expect(spaces.map((s) => s.id)).toEqual(['default', 'work12345']);
    expect(active).toBe('default');
    const reordered = cleanSpaces({ spaces: [{ id: 'work12345', name: 'Work' }, { id: 'default', name: 'Personal' }] });
    expect(reordered.spaces.map((s) => s.id)).toEqual(['work12345', 'default']);
  });

  it(`keeps at most ${MAX_SPACES} spaces`, () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `space${String(i).padStart(4, '0')}`, name: `S${i}` }));
    const { spaces } = cleanSpaces({ spaces: many });
    expect(spaces).toHaveLength(MAX_SPACES);
    expect(spaces[0].id).toBe('default');
  });

  it('records each saved tab’s space; old sessions land in the default space', () => {
    const session = cleanSession({
      tabs: [
        { url: 'https://a.com', space: 'work12345' },
        { url: 'https://b.com', space: '<script>' },
        { url: 'https://c.com' }, // saved before spaces existed
      ],
      active: 0,
    });
    expect(session?.tabs.map((t) => t.space)).toEqual(['work12345', 'default', 'default']);
  });

  it('stores spaces apart from the session', () => {
    const { kv } = memoryDb();
    const store = createSessionStore(kv);
    expect(store.spaces().spaces).toEqual([DEFAULT_SPACE]);
    const saved = store.saveSpaces({ spaces: [DEFAULT_SPACE, { id: 'work12345', name: 'Work', color: 'pink', identity: 'default' }], active: 'work12345' });
    expect(saved.active).toBe('work12345');
    expect(store.spaces()).toEqual(saved);
    store.save({ tabs: [{ url: 'https://a.com', space: 'work12345' }], active: 0 });
    expect(store.get()?.tabs[0].space).toBe('work12345');
    expect(store.spaces().spaces).toHaveLength(2); // saving tabs leaves the spaces alone
  });
});
