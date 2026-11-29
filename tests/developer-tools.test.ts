import { describe, expect, it } from 'vitest';
import { parseColor, rgbToHsl, toHex, toHslString, toRgbString } from '../src/renderer/developer/lib/color';
import { base64Decode, base64Encode, hashText, urlDecode, urlEncode, uuidv4 } from '../src/renderer/developer/lib/encoding';
import { diffJson } from '../src/renderer/developer/lib/json-diff';
import { decodeJwt } from '../src/renderer/developer/lib/jwt';
import { findMatches, highlightSegments } from '../src/renderer/developer/lib/regex';
import { formatRelative, parseTimestamp } from '../src/renderer/developer/lib/time';
import { formatBytes, statusTone } from '../src/renderer/developer/lib/format';
import { deleteCollection, deleteRequest, findRequest, renameCollection, renameRequest, saveRequest } from '../src/renderer/developer/lib/collections';
import { emptyDraft, newRow, type Collection } from '../src/developer/model';

describe('JSON diff', () => {
  it('lists added, removed and changed paths', () => {
    const a = { name: 'Ann', age: 30, tags: ['a', 'b'], nested: { x: 1, 'odd key': true }, gone: null };
    const b = { name: 'Ann', age: 31, tags: ['a'], nested: { x: 1, 'odd key': false, y: [1] }, extra: 'new' };
    expect(diffJson(a, b)).toEqual([
      { path: '$.age', kind: 'changed', before: 30, after: 31 },
      { path: '$.tags[1]', kind: 'removed', before: 'b' },
      { path: '$.nested["odd key"]', kind: 'changed', before: true, after: false },
      { path: '$.nested.y', kind: 'added', after: [1] },
      { path: '$.gone', kind: 'removed', before: null },
      { path: '$.extra', kind: 'added', after: 'new' },
    ]);
  });

  it('treats type changes as changed and equal documents as no diff', () => {
    expect(diffJson({ a: [1] }, { a: { 0: 1 } })).toEqual([{ path: '$.a', kind: 'changed', before: [1], after: { 0: 1 } }]);
    expect(diffJson([1, { a: 'x' }], [1, { a: 'x' }])).toEqual([]);
    expect(diffJson(1, '1')).toHaveLength(1);
  });
});

describe('Base64 and URL encoding', () => {
  it('round-trips UTF-8 text, with a URL-safe option', () => {
    expect(base64Encode('héllo 👋')).toBe(Buffer.from('héllo 👋').toString('base64'));
    expect(base64Decode(base64Encode('héllo 👋'))).toBe('héllo 👋');
    const urlSafe = base64Encode('??>>', true);
    expect(urlSafe).toBe('Pz8-Pg');
    expect(base64Decode(urlSafe)).toBe('??>>');
    expect(base64Decode(' aGVs\nbG8= ')).toBe('hello');
  });

  it('explains invalid Base64', () => {
    expect(() => base64Decode('abc$')).toThrow(/Not valid Base64/);
    expect(() => base64Decode('abcde')).toThrow(/length/);
    expect(() => base64Decode('/w==')).toThrow(/UTF-8/);
  });

  it('encodes components vs whole URLs', () => {
    expect(urlEncode('a b&c=d/é', 'component')).toBe('a%20b%26c%3Dd%2F%C3%A9');
    expect(urlEncode('https://x.dev/a b?q=1&r=é', 'uri')).toBe('https://x.dev/a%20b?q=1&r=%C3%A9');
    expect(urlDecode('a%20b%26c', 'component')).toBe('a b&c');
    expect(urlDecode('a+b', 'component', true)).toBe('a b');
    expect(urlDecode('%26', 'uri')).toBe('%26'); // decodeURI keeps reserved characters
    expect(() => urlDecode('%E0%A4%A', 'component')).toThrow(/Malformed/);
  });
});

describe('hashes and UUIDs', () => {
  it('hashes text with SHA-256 and SHA-1', async () => {
    expect(await hashText('abc', 'SHA-256')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await hashText('abc', 'SHA-1')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
  });

  it('formats v4 UUIDs', () => {
    expect(uuidv4(new Uint8Array(16))).toBe('00000000-0000-4000-8000-000000000000');
    const ids = new Set(Array.from({ length: 100 }, () => uuidv4()));
    expect(ids.size).toBe(100);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('timestamps', () => {
  const now = Date.UTC(2024, 0, 1, 12);
  it('reads seconds, milliseconds and dates', () => {
    expect(parseTimestamp('1704110400', now)).toMatchObject({ readAs: 'seconds', ms: now, iso: '2024-01-01T12:00:00.000Z', relative: 'now' });
    expect(parseTimestamp('1704110400000', now)).toMatchObject({ readAs: 'milliseconds', seconds: 1704110400 });
    expect(parseTimestamp('2024-01-01T09:00:00Z', now)).toMatchObject({ readAs: 'date', relative: '3 hours ago' });
  });

  it('rejects junk and out-of-range values', () => {
    expect(() => parseTimestamp('soon', now)).toThrow(/Couldn't read/);
    expect(() => parseTimestamp('', now)).toThrow();
    expect(() => parseTimestamp('99999999999999999999', now)).toThrow(/outside the range/);
  });

  it('formats relative times', () => {
    expect(formatRelative(now + 2 * 86400000, now)).toBe('in 2 days');
    expect(formatRelative(now - 90 * 1000, now)).toBe('1 minute ago');
  });
});

describe('regex tester', () => {
  it('lists matches with capture groups', () => {
    const r = findMatches('(?<user>\\w+)@(\\w+)\\.com', 'g', 'ann@x.com, bob@y.com');
    expect(r.ok && r.matches.map((m) => [m.index, m.text, m.groups, m.named.user])).toEqual([
      [0, 'ann@x.com', ['ann', 'x'], 'ann'],
      [11, 'bob@y.com', ['bob', 'y'], 'bob'],
    ]);
  });

  it('returns only the first match without g, and survives empty matches', () => {
    const first = findMatches('\\d', '', 'a1b2');
    expect(first.ok && first.matches.map((m) => m.text)).toEqual(['1']);
    const empty = findMatches('x*', 'g', 'abc');
    expect(empty.ok && empty.matches).toHaveLength(4);
  });

  it('explains invalid patterns and flags', () => {
    expect(findMatches('(', 'g', 'x')).toMatchObject({ ok: false, error: expect.stringMatching(/Invalid pattern/) });
    expect(findMatches('a', 'gq', 'x')).toMatchObject({ ok: false, error: expect.stringMatching(/Unknown flag "q"/) });
    expect(findMatches('a', 'gg', 'x')).toMatchObject({ ok: false });
  });

  it('splits text into highlighted segments', () => {
    const r = findMatches('b+', 'g', 'abbcb');
    expect(r.ok && highlightSegments('abbcb', r.matches)).toEqual([
      { text: 'a', match: -1 },
      { text: 'bb', match: 0 },
      { text: 'c', match: -1 },
      { text: 'b', match: 1 },
    ]);
  });
});

describe('JWT decoder', () => {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: '42', name: 'Zoë', exp: 1700000000, iat: 1690000000 })}.sig`;

  it('decodes header, payload and expiry', () => {
    const d = decodeJwt(`Bearer ${token}`, 1700000001000);
    expect(d.header).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(d.payload).toMatchObject({ sub: '42', name: 'Zoë' });
    expect(d.expiresAt).toBe(1700000000000);
    expect(d.issuedAt).toBe(1690000000000);
    expect(d.expired).toBe(true);
    expect(decodeJwt(token, 0).expired).toBe(false);
  });

  it('explains malformed tokens', () => {
    expect(() => decodeJwt('abc')).toThrow(/3 parts/);
    expect(() => decodeJwt('a.b.c.d.e')).toThrow(/JWE/);
    expect(() => decodeJwt(`${part({ alg: 'none' })}.@@@.x`)).toThrow(/payload isn't valid Base64URL/);
    expect(() => decodeJwt(`${Buffer.from('nope').toString('base64url')}.${part({})}.x`)).toThrow(/header isn't valid JSON/);
  });
});

describe('colour conversion', () => {
  it('parses hex, rgb and hsl', () => {
    expect(parseColor('#3b82f6')).toEqual({ r: 59, g: 130, b: 246, a: 1 });
    expect(parseColor('fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('#00000080')).toEqual({ r: 0, g: 0, b: 0, a: 0.502 });
    expect(parseColor('rgb(59, 130, 246)')).toEqual({ r: 59, g: 130, b: 246, a: 1 });
    expect(parseColor('rgb(59 130 246 / 50%)')).toEqual({ r: 59, g: 130, b: 246, a: 0.5 });
    expect(parseColor('hsl(0, 100%, 50%)')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(() => parseColor('blurple')).toThrow(/hex colour/);
    expect(() => parseColor('rgb(1,2)')).toThrow(/3 values/);
  });

  it('converts between formats', () => {
    const c = parseColor('#3b82f6');
    expect(toHex(c)).toBe('#3b82f6');
    expect(toRgbString(c)).toBe('rgb(59, 130, 246)');
    expect(rgbToHsl(c)).toEqual({ h: 217.2, s: 91.2, l: 59.8 });
    expect(toHslString(parseColor('#ffffff'))).toBe('hsl(0, 0%, 100%)');
    expect(toHex(parseColor(toHslString(c)))).toBe('#3b82f6');
  });
});

describe('format helpers', () => {
  it('formats sizes and status tones', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect([200, 301, 404, 503, 0].map(statusTone)).toEqual(['green', 'blue', 'amber', 'red', '']);
  });
});

describe('collection edits', () => {
  const base = (): Collection[] => [
    { id: 'c1', name: 'One', requests: [{ id: 'r1', name: 'First', request: emptyDraft(), updatedAt: 1 }] },
    { id: 'c2', name: 'Two', requests: [] },
  ];
  const draft = { ...emptyDraft(), url: 'http://x/new' };

  it('adds to an existing or a new collection', () => {
    const a = saveRequest(base(), { collectionId: 'c2' }, ' Mine ', draft, null, 5);
    expect(a.collectionId).toBe('c2');
    expect(a.collections[1].requests).toEqual([{ id: a.requestId, name: 'Mine', request: draft, updatedAt: 5 }]);
    const b = saveRequest(base(), { newCollectionName: 'Fresh' }, 'R', draft);
    expect(b.collections).toHaveLength(3);
    expect(b.collections[2]).toMatchObject({ id: b.collectionId, name: 'Fresh', requests: [{ name: 'R' }] });
    expect(() => saveRequest(base(), { collectionId: 'gone' }, 'R', draft)).toThrow(/no longer exists/);
  });

  it('updates in place and moves between collections', () => {
    const same = saveRequest(base(), { collectionId: 'c1' }, 'First', draft, 'r1');
    expect(same.collections[0].requests).toHaveLength(1);
    expect(same.collections[0].requests[0].request.url).toBe('http://x/new');
    const moved = saveRequest(base(), { collectionId: 'c2' }, 'First', draft, 'r1');
    expect(moved.collections[0].requests).toEqual([]);
    expect(moved.collections[1].requests[0].id).toBe('r1');
  });

  it('stores a copy, not the live draft', () => {
    const live = { ...emptyDraft(), params: [newRow('a', '1')] };
    const saved = saveRequest(base(), { collectionId: 'c1' }, 'Copy', live);
    live.params[0].value = 'changed';
    expect(findRequest(saved.collections, saved.requestId)?.request.request.params[0].value).toBe('1');
  });

  it('renames and deletes', () => {
    expect(renameCollection(base(), 'c1', ' New ')[0].name).toBe('New');
    expect(renameCollection(base(), 'c1', '  ')[0].name).toBe('One');
    expect(deleteCollection(base(), 'c1').map((c) => c.id)).toEqual(['c2']);
    expect(renameRequest(base(), 'r1', 'Renamed')[0].requests[0].name).toBe('Renamed');
    expect(deleteRequest(base(), 'r1')[0].requests).toEqual([]);
    expect(findRequest(base(), 'r1')?.collection.id).toBe('c1');
    expect(findRequest(base(), 'nope')).toBeNull();
  });
});
