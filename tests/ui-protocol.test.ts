import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ protocol: {} }));
const { resolveUiFile } = await import('../src/browser/ui-protocol');

describe('jape-ui:// only serves files from the UI folder', () => {
  const root = '/app/src/ui';
  it('maps paths inside the folder', () => {
    expect(resolveUiFile('jape-ui://app/index.html?theme=dark', root)).toBe(path.join(root, 'index.html'));
    expect(resolveUiFile('jape-ui://app/gen/workspaces.js', root)).toBe(path.join(root, 'gen/workspaces.js'));
    expect(resolveUiFile('jape-ui://app/', root)).toBe(path.join(root, 'index.html'));
  });
  it('never resolves outside the folder, however the path is written', () => {
    for (const tricky of [
      'jape-ui://app/../../etc/passwd', // the URL parser folds ".." away first
      'jape-ui://app/%2e%2e/%2e%2e/main.js',
      'jape-ui://app/..%2f..%2fmain.js', // encoded slashes survive parsing; caught by the folder check
      'jape-ui://app/..%5c..%5cmain.js',
    ]) {
      const file = resolveUiFile(tricky, root);
      expect(file === null || file.startsWith(root + path.sep), `${tricky} → ${file}`).toBe(true);
    }
    expect(resolveUiFile('jape-ui://app/..%2f..%2fmain.js', root)).toBeNull();
  });
  it('refuses other hosts, schemes and malformed input', () => {
    for (const bad of ['jape-ui://other/index.html', 'https://app/index.html', 'jape-ui://app/a%00.html', 'jape-ui://app/%E0%A4%A', 'not a url']) {
      expect(resolveUiFile(bad, root), bad).toBeNull();
    }
  });
});
