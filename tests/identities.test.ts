import { describe, expect, it } from 'vitest';
import { cleanIdentity, createIdentitiesStore, DEFAULT_IDENTITY, MAX_IDENTITIES } from '../src/browser/identities';
import { DEFAULT_PARTITION, identityIdOf, identityPartition, isAllowedPartition, isPrivatePartition, privatePartition } from '../src/browser/partitions';
import { cleanSession } from '../src/tabs/session-store';
import { memoryDb } from './helpers';

describe('partitions', () => {
  it('allows only Jape partitions', () => {
    expect(isAllowedPartition(DEFAULT_PARTITION)).toBe(true);
    expect(isAllowedPartition(identityPartition('abcd1234'))).toBe(true);
    expect(isAllowedPartition(privatePartition('abcd1234'))).toBe(true);
    for (const bad of ['persist:other', '', 'persist:jape-id-../x', 'jape-private-', undefined, 5]) expect(isAllowedPartition(bad)).toBe(false);
  });

  it('tells private and identity partitions apart', () => {
    expect(isPrivatePartition(privatePartition('abcd1234'))).toBe(true);
    expect(isPrivatePartition(identityPartition('abcd1234'))).toBe(false);
    expect(identityIdOf(identityPartition('abcd1234'))).toBe('abcd1234');
    expect(identityIdOf(DEFAULT_PARTITION)).toBeNull();
  });
});

describe('identities', () => {
  it('validates', () => {
    expect(cleanIdentity({ id: 'abcd1234', name: '  Work  ', color: 'green' })).toEqual({ id: 'abcd1234', name: 'Work', color: 'green' });
    expect(cleanIdentity({ id: 'abcd1234', name: 'X', color: 'neon' })?.color).toBe('blue');
    expect(cleanIdentity({ id: '../etc', name: 'X' })).toBeNull();
    expect(cleanIdentity({ id: 'abcd1234', name: '   ' })).toBeNull();
  });

  it('always lists the default first, adds, renames, limits and removes', () => {
    const { kv } = memoryDb();
    const store = createIdentitiesStore(kv);
    expect(store.list()).toEqual([DEFAULT_IDENTITY]);
    store.save({ id: 'aaaa1111', name: 'Work', color: 'blue' });
    store.save({ id: 'default', name: 'Me', color: 'gray' });
    expect(store.list().map((i) => i.name)).toEqual(['Me', 'Work']);
    for (let n = 0; n < MAX_IDENTITIES; n++) store.save({ id: `bbbb${1000 + n}`, name: `C${n}`, color: 'pink' });
    expect(store.list()).toHaveLength(MAX_IDENTITIES);
    expect(store.save({ id: 'cccc0000', name: 'One more' })).toEqual({ error: expect.stringMatching(/up to/) });
    store.remove('default');
    expect(store.list()[0].id).toBe('default');
    expect(store.remove('aaaa1111').some((i) => i.id === 'aaaa1111')).toBe(false);
  });

  it('keeps each saved tab\'s identity', () => {
    expect(cleanSession({ tabs: [{ url: 'https://a.com', identity: 'aaaa1111' }, { url: 'https://b.com', identity: '../x' }], active: 0 })?.tabs.map((t) => t.identity)).toEqual(['aaaa1111', 'default']);
  });
});
