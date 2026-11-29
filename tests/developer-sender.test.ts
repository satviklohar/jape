import { describe, expect, it } from 'vitest';
import { createSender, describeNetError, looksTextual, sanitizeSendInput, type FetchLike } from '../src/developer/sender';

const input = (patch: Record<string, unknown> = {}) => ({ id: 'r1', method: 'GET', url: 'https://api.test/x', headers: [], body: null, ...patch });

/** A fetch that never answers until aborted. */
const hanging: FetchLike = (_url, init) =>
  new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

describe('send input validation', () => {
  it('accepts a well-formed request', () => {
    expect(sanitizeSendInput(input({ headers: [['X-A', '1']], method: 'POST', body: '{}' }))).toEqual({
      ok: true,
      value: { id: 'r1', method: 'POST', url: 'https://api.test/x', headers: [['X-A', '1']], body: '{}' },
    });
  });

  it('rejects anything unsafe or malformed', () => {
    for (const bad of [
      null,
      input({ id: '../x' }),
      input({ method: 'TRACE' }),
      input({ url: 'file:///etc/passwd' }),
      input({ url: 'not a url' }),
      input({ headers: [['Bad Header', 'x']] }),
      input({ headers: [['X', 'a\nb']] }),
      input({ headers: 'x' }),
      input({ body: 5, method: 'POST' }),
      input({ body: 'x' }), // GET with body
    ]) {
      expect(sanitizeSendInput(bad).ok).toBe(false);
    }
  });

  it('caps maxBytes at 5 MB and timeoutMs at 30 s', () => {
    const r = sanitizeSendInput(input({ maxBytes: 1e12, timeoutMs: 1e9 }));
    expect(r.ok && r.value.maxBytes).toBe(5 * 1024 * 1024);
    expect(r.ok && r.value.timeoutMs).toBe(30_000);
    const none = sanitizeSendInput(input({ maxBytes: -1, timeoutMs: 'x' }));
    expect(none.ok && 'maxBytes' in none.value).toBe(false);
  });
});

describe('sender', () => {
  it('returns status, headers, size and text body', async () => {
    let seen: Parameters<FetchLike> | null = null;
    const sender = createSender(async (...args) => {
      seen = args;
      return new Response('{"ok":true}', { status: 201, statusText: 'Created', headers: { 'Content-Type': 'application/json', 'X-Req': 'abc' } });
    });
    const r = await sender.send(input({ method: 'POST', body: '{"a":1}', headers: [['Content-Type', 'application/json']] }));
    expect(seen![0]).toBe('https://api.test/x');
    expect(seen![1]).toMatchObject({ method: 'POST', body: '{"a":1}', redirect: 'follow' });
    expect(r).toMatchObject({ ok: true, status: 201, statusText: 'Created', body: '{"ok":true}', size: 11, truncated: false, binary: false, contentType: 'application/json' });
    expect(r.ok && r.headers).toContainEqual(['x-req', 'abc']);
    expect(sender.running()).toBe(0);
  });

  it('truncates large bodies at the cap', async () => {
    const sender = createSender(async () => new Response('x'.repeat(5000), { headers: { 'content-type': 'text/plain' } }), { maxBytes: 1000 });
    const r = await sender.send(input());
    expect(r).toMatchObject({ ok: true, size: 1000, truncated: true });
    expect(r.ok && r.body.length).toBe(1000);
  });

  it('does not decode binary bodies', async () => {
    const sender = createSender(async () => new Response(new Uint8Array([0x89, 0x50, 0, 1]), { headers: { 'content-type': 'image/png' } }));
    expect(await sender.send(input())).toMatchObject({ ok: true, binary: true, body: '', size: 4 });
  });

  it('times out', async () => {
    const sender = createSender(hanging, { timeoutMs: 20 });
    const r = await sender.send(input());
    expect(r).toMatchObject({ ok: false, kind: 'timeout' });
  });

  it('uses a shorter per-request timeout when asked', async () => {
    const sender = createSender(hanging, { timeoutMs: 10_000 });
    expect(await sender.send(input({ timeoutMs: 20 }))).toMatchObject({ ok: false, kind: 'timeout', error: expect.stringMatching(/after 20 ms/) });
  });

  it('can be cancelled by id', async () => {
    const sender = createSender(hanging);
    const pending = sender.send(input({ id: 'abc' }));
    expect(sender.cancel('abc')).toBe(true);
    expect(await pending).toMatchObject({ ok: false, kind: 'cancelled' });
    expect(sender.cancel('abc')).toBe(false);
  });

  it('refuses a second request with a running id', async () => {
    const sender = createSender(hanging);
    const first = sender.send(input());
    expect(await sender.send(input())).toMatchObject({ ok: false, kind: 'invalid' });
    sender.cancel('r1');
    await first;
  });

  it('turns network failures into readable errors', async () => {
    const sender = createSender(async () => {
      throw new Error('net::ERR_CONNECTION_REFUSED');
    });
    const r = await sender.send(input());
    expect(r).toMatchObject({ ok: false, kind: 'network' });
    expect(!r.ok && r.error).toMatch(/Connection refused/);
    expect(await sender.send({ id: 'x', method: 'GET', url: 'ftp://x' })).toMatchObject({ ok: false, kind: 'invalid' });
  });
});

describe('helpers', () => {
  it('describes Chromium and Node network errors', () => {
    expect(describeNetError(new Error('net::ERR_NAME_NOT_RESOLVED'))).toMatch(/doesn't resolve/);
    expect(describeNetError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }))).toMatch(/Connection refused/);
    expect(describeNetError(new Error('net::ERR_CERT_AUTHORITY_INVALID'))).toMatch(/certificate/);
    expect(describeNetError(new Error('net::ERR_WEIRD_THING'))).toBe('Request failed (ERR_WEIRD_THING).');
  });

  it('decides whether a body is text', () => {
    const plain = new TextEncoder().encode('hello');
    expect(looksTextual('application/vnd.api+json; charset=utf-8', plain)).toBe(true);
    expect(looksTextual('image/png', plain)).toBe(false);
    expect(looksTextual('', plain)).toBe(true);
    expect(looksTextual('', new Uint8Array([1, 0, 2]))).toBe(false);
  });
});

describe('sender against a real local server', () => {
  it('sends method, headers and body, follows redirects, and stops large downloads', async () => {
    const { createServer } = await import('node:http');
    const seen: { method?: string; auth?: string; body?: string } = {};
    const server = createServer((req, res) => {
      if (req.url === '/old') return res.writeHead(302, { location: '/echo' }).end();
      if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        const chunk = 'x'.repeat(64 * 1024);
        let sent = 0;
        const pump = () => {
          while (sent < 200 && res.write(chunk)) sent++;
          if (sent < 200) res.once('drain', pump);
          else res.end();
        };
        res.on('error', () => {});
        return pump();
      }
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        Object.assign(seen, { method: req.method, auth: req.headers.authorization, body });
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ got: body }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const sender = createSender((url, init) => fetch(url, init), { maxBytes: 100_000 });
    try {
      const r = await sender.send(input({ method: 'POST', url: `http://127.0.0.1:${port}/echo`, headers: [['Authorization', 'Bearer t']], body: 'hello' }));
      expect(r).toMatchObject({ ok: true, status: 200, body: '{"got":"hello"}' });
      expect(seen).toEqual({ method: 'POST', auth: 'Bearer t', body: 'hello' });

      const redirected = await sender.send(input({ id: 'r2', url: `http://127.0.0.1:${port}/old` }));
      expect(redirected).toMatchObject({ ok: true, redirected: true, finalUrl: `http://127.0.0.1:${port}/echo` });

      const big = await sender.send(input({ id: 'r3', url: `http://127.0.0.1:${port}/big` }));
      expect(big).toMatchObject({ ok: true, truncated: true, size: 100_000 });
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
    // A port that was just freed, on a fresh connection, so nothing is listening there.
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    const freePort = (probe.address() as { port: number }).port;
    await new Promise((r) => probe.close(r));
    const refused = await sender.send(input({ id: 'r4', url: `http://127.0.0.1:${freePort}/` }));
    expect(refused).toMatchObject({ ok: false, kind: 'network', error: expect.stringMatching(/Connection refused/) });
  });
});
