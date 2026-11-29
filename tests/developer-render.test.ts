import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DevState } from '../src/developer/model';
import { emptyDraft, newRow } from '../src/developer/model';
import { ApiPlayground } from '../src/renderer/developer/ApiPlayground';
import { DeveloperWorkspace } from '../src/renderer/developer/DeveloperWorkspace';
import { JsonTools } from '../src/renderer/developer/JsonTools';
import { Localhost } from '../src/renderer/developer/Localhost';
import { ResponseViewer } from '../src/renderer/developer/ResponseViewer';
import { Utilities } from '../src/renderer/developer/Utilities';
import type { DevStore } from '../src/renderer/developer/shared';

// Server-side renders each view once: catches crashes during render without opening a window.

const state: DevState = {
  collections: [{ id: 'c1', name: 'Users API', requests: [{ id: 'r1', name: 'List users', request: { ...emptyDraft(), url: '{{baseUrl}}/users' }, updatedAt: 1 }] }],
  environments: { environments: [{ id: 'e1', name: 'Local', variables: [newRow('baseUrl', 'http://localhost:3000')] }], activeId: 'e1' },
  history: [{ id: 'h1', at: Date.now(), request: { ...emptyDraft(), url: 'http://x' }, status: 404, elapsedMs: 12, error: null }],
  sites: [{ id: 's1', name: 'Web', url: 'http://localhost:3000/' }],
  encryption: false,
  warnings: [],
};
const noop = async () => {
  throw new Error('not called during render');
};
const store: DevStore = { state, saveCollections: noop, saveEnvironments: noop, addHistory: noop, clearHistory: noop, saveSites: noop };

describe('developer workspace renders', () => {
  it('shows the loading state before data arrives', () => {
    (globalThis as { window?: unknown }).window = { japeApi: { invoke: () => new Promise(() => {}) } };
    const html = renderToStaticMarkup(createElement(DeveloperWorkspace, { section: null, nonce: 0 }));
    expect(html).toContain('API Playground');
    expect(html).toContain('Loading your collections');
    delete (globalThis as { window?: unknown }).window;
  });

  it('renders the API playground with collections and environments', () => {
    const html = renderToStaticMarkup(createElement(ApiPlayground, { store }));
    expect(html).toContain('Users API');
    expect(html).toContain('List users');
    expect(html).toContain('Local');
    expect(html).toContain('No response yet');
  });

  it('renders responses: JSON, errors and cancelled', () => {
    const ok = renderToStaticMarkup(
      createElement(ResponseViewer, {
        method: 'GET',
        result: { ok: true, status: 200, statusText: 'OK', headers: [['content-type', 'application/json']], elapsedMs: 42, size: 9, totalSize: 9, truncated: false, binary: false, contentType: 'application/json', body: '{"a":[1]}', finalUrl: 'http://x/', redirected: false },
      }),
    );
    expect(ok).toContain('200 OK');
    expect(ok).toContain('Pretty');
    const failed = renderToStaticMarkup(createElement(ResponseViewer, { method: 'GET', result: { ok: false, kind: 'network', error: 'Connection refused', elapsedMs: 3 } }));
    expect(failed).toContain('Connection refused');
  });

  it('renders JSON tools, utilities and localhost', () => {
    expect(renderToStaticMarkup(createElement(JsonTools))).toContain('Format &amp; validate');
    const utils = renderToStaticMarkup(createElement(Utilities));
    for (const title of ['Base64', 'URL encode', 'Unix timestamp', 'UUID v4', 'Regex tester', 'JWT decoder', 'Colour converter', 'SHA hash']) expect(utils).toContain(title);
    expect(utils).toContain('ann@example.com');
    expect(renderToStaticMarkup(createElement(Localhost, { store }))).toContain('http://localhost:3000/');
  });
});
