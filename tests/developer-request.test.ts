import { describe, expect, it } from 'vitest';
import { checkJson, lineAndColumn, scanJson } from '../src/developer/json-check';
import { emptyDraft, newRow, type Environment, type RequestDraft } from '../src/developer/model';
import {
  buildUrl,
  missingVariables,
  normalizeRequestUrl,
  prepareRequest,
  splitUrlQuery,
  substitute,
  utf8ToBase64,
  variablesOf,
} from '../src/developer/request-builder';

const env = (vars: Record<string, string>, name = 'Local'): Environment => ({
  id: 'env1',
  name,
  variables: Object.entries(vars).map(([k, v]) => newRow(k, v)),
});
const draft = (patch: Partial<RequestDraft>): RequestDraft => ({ ...emptyDraft(), ...patch });

describe('variable substitution', () => {
  it('replaces known names, tolerates spaces and reports unknown ones', () => {
    const missing = new Set<string>();
    const vars = new Map([
      ['host', 'api.test'],
      ['v', '2'],
    ]);
    expect(substitute('https://{{host}}/v{{ v }}/{{nope}}', vars, missing)).toBe('https://api.test/v2/{{nope}}');
    expect([...missing]).toEqual(['nope']);
  });

  it('ignores disabled and blank rows, later rows win', () => {
    const e = env({ a: '1', b: '2' });
    e.variables.push({ ...newRow('a', 'override') }, { ...newRow('c', '3'), enabled: false }, newRow('  ', 'x'));
    expect(Object.fromEntries(variablesOf(e))).toEqual({ a: 'override', b: '2' });
  });

  it('finds missing variables across url, params, headers, auth and body', () => {
    const d = draft({
      method: 'POST',
      url: '{{base}}/x',
      params: [newRow('q', '{{query}}')],
      headers: [newRow('X-Id', '{{id}}'), { ...newRow('X-Off', '{{off}}'), enabled: false }],
      auth: { ...emptyDraft().auth, type: 'bearer', token: '{{token}}' },
      bodyType: 'json',
      body: '{"a": "{{bodyVar}}"}',
    });
    expect(missingVariables(d, env({ base: 'http://x' })).sort()).toEqual(['bodyVar', 'id', 'query', 'token']);
  });
});

describe('URL and query building', () => {
  it('splits a query into decoded pairs', () => {
    expect(splitUrlQuery('https://x.dev/a?q=hello%20world&flag&b=1+2#top')).toEqual({
      base: 'https://x.dev/a',
      params: [
        { key: 'q', value: 'hello world' },
        { key: 'flag', value: '' },
        { key: 'b', value: '1 2' },
      ],
    });
    expect(splitUrlQuery('{{base}}/users')).toEqual({ base: '{{base}}/users', params: [] });
  });

  it('appends encoded params, merging with an existing query', () => {
    expect(buildUrl('https://x.dev/a', [{ key: 'q', value: 'a b&c' }])).toBe('https://x.dev/a?q=a%20b%26c');
    expect(buildUrl('https://x.dev/a?x=1', [{ key: 'y', value: '2' }])).toBe('https://x.dev/a?x=1&y=2');
    expect(buildUrl('https://x.dev/a?', [{ key: 'y', value: '2' }])).toBe('https://x.dev/a?y=2');
    expect(buildUrl('https://x.dev/a#frag', [])).toBe('https://x.dev/a');
  });

  it('normalises URLs and only allows http(s)', () => {
    expect(normalizeRequestUrl('localhost:3000/api')).toEqual({ ok: true, url: 'http://localhost:3000/api' });
    expect(normalizeRequestUrl('example.com')).toEqual({ ok: true, url: 'http://example.com/' });
    expect(normalizeRequestUrl('https://example.com/a b')).toEqual({ ok: true, url: 'https://example.com/a%20b' });
    expect(normalizeRequestUrl('file:///etc/passwd').ok).toBe(false);
    expect(normalizeRequestUrl('javascript:alert(1)').ok).toBe(false);
    expect(normalizeRequestUrl('  ').ok).toBe(false);
  });
});

describe('prepareRequest', () => {
  it('builds a full request with env variables, params, headers and bearer auth', () => {
    const d = draft({
      method: 'POST',
      url: '{{base}}/users',
      params: [newRow('page', '{{page}}'), { ...newRow('off', '1'), enabled: false }],
      headers: [newRow('X-Trace', 'abc'), newRow('', 'ignored')],
      auth: { ...emptyDraft().auth, type: 'bearer', token: '{{token}}' },
      bodyType: 'json',
      body: '{"name": "{{name}}"}',
    });
    const r = prepareRequest(d, env({ base: 'https://api.test', page: '2', token: 's3cret', name: 'Ann' }), 'req1');
    expect(r).toEqual({
      ok: true,
      request: {
        id: 'req1',
        method: 'POST',
        url: 'https://api.test/users?page=2',
        headers: [
          ['X-Trace', 'abc'],
          ['Authorization', 'Bearer s3cret'],
          ['Content-Type', 'application/json'],
        ],
        body: '{"name": "Ann"}',
      },
    });
  });

  it('encodes basic auth as UTF-8 and API keys as a custom header', () => {
    const basic = prepareRequest(draft({ url: 'http://x', auth: { ...emptyDraft().auth, type: 'basic', username: 'zoë', password: 'pä' } }), null, 'a');
    expect(basic.ok && basic.request.headers).toEqual([['Authorization', `Basic ${utf8ToBase64('zoë:pä')}`]]);
    expect(utf8ToBase64('zoë:pä')).toBe(Buffer.from('zoë:pä').toString('base64'));
    const key = prepareRequest(draft({ url: 'http://x', auth: { ...emptyDraft().auth, type: 'apikey', keyName: 'X-Key', keyValue: 'k' } }), null, 'b');
    expect(key.ok && key.request.headers).toEqual([['X-Key', 'k']]);
  });

  it('encodes form bodies and keeps a user-set Content-Type', () => {
    const r = prepareRequest(
      draft({ method: 'PUT', url: 'http://x', bodyType: 'form', form: [newRow('a', '1 2'), newRow('b', '&')], headers: [newRow('content-type', 'application/x-www-form-urlencoded; charset=utf-8')] }),
      null,
      'c',
    );
    expect(r.ok && r.request.body).toBe('a=1+2&b=%26');
    expect(r.ok && r.request.headers).toEqual([['content-type', 'application/x-www-form-urlencoded; charset=utf-8']]);
  });

  it('reports unknown variables, invalid JSON and bodies on GET before sending', () => {
    const r = prepareRequest(draft({ method: 'POST', url: '{{base}}/x', bodyType: 'json', body: '{"a": 1,}' }), env({}, 'Staging'), 'd');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]).toBe('Unknown variables in environment "Staging": {{base}}.');
    expect(r.errors[1]).toMatch(/JSON body is invalid\. Line 1, column 9: Trailing comma/);

    const get = prepareRequest(draft({ method: 'GET', url: 'http://x', bodyType: 'text', body: 'hi' }), null, 'e');
    expect(!get.ok && get.errors).toEqual(['GET requests can\'t have a body. Set Body to "None" or pick another method.']);
  });

  it('rejects bad header names and values', () => {
    const r = prepareRequest(draft({ url: 'http://x', headers: [newRow('Bad Name', 'x'), newRow('X-Ok', 'a\r\nInjected: 1')] }), null, 'f');
    expect(!r.ok && r.errors.length).toBe(2);
  });
});

describe('JSON error positions', () => {
  it('converts offsets to line and column', () => {
    expect(lineAndColumn('ab\ncd\nef', 4)).toEqual({ line: 2, column: 2 });
    expect(lineAndColumn('x', 0)).toEqual({ line: 1, column: 1 });
  });

  it('accepts what JSON.parse accepts', () => {
    for (const ok of ['{}', '[]', ' 1 ', '-0.5e+10', '"\\u00e9\\n"', '{"a":[true,false,null,{"b":"c"}]}', 'null']) {
      expect(scanJson(ok)).toBeNull();
      expect(checkJson(ok).ok).toBe(true);
    }
  });

  it('finds the location and cause of common mistakes', () => {
    const cases: [string, number, number, RegExp][] = [
      ['{\n  "a": 1,\n  "b": 2,\n}', 4, 1, /Trailing comma/],
      ['{\n  "a": 1\n  "b": 2\n}', 3, 3, /Expected ',' or '}'/],
      ["{'a': 1}", 1, 2, /double quotes/],
      ['[1, 2', 1, 6, /Expected ',' or ']'/],
      ['{"a": "unterminated}', 1, 7, /Unterminated string/],
      ['{"a": tru}', 1, 7, /Unexpected 't'/],
      ['', 1, 1, /Empty input/],
      ['{} x', 1, 4, /after the end/],
      ['{"a": 01}', 1, 8, /Expected ',' or '}'/],
      ['"bad \\q escape"', 1, 6, /Invalid escape/],
    ];
    for (const [text, line, column, message] of cases) {
      const r = checkJson(text);
      expect(r.ok, text).toBe(false);
      if (r.ok) continue;
      expect({ line: r.error.line, column: r.error.column }, text).toEqual({ line, column });
      expect(r.error.message, text).toMatch(message);
    }
  });
});
