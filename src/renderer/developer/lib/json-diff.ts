// Structural comparison of two JSON values. Objects are compared by key, arrays by index.

export type DiffKind = 'added' | 'removed' | 'changed';
export interface DiffEntry {
  path: string;
  kind: DiffKind;
  before?: unknown;
  after?: unknown;
}

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** JSONPath-style: $.user.name, $.items[2], $["odd key"]. */
export const childPath = (parent: string, key: string | number): string =>
  typeof key === 'number' ? `${parent}[${key}]` : IDENT_RE.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export function diffJson(a: unknown, b: unknown, path = '$', out: DiffEntry[] = []): DiffEntry[] {
  if (Array.isArray(a) && Array.isArray(b)) {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const p = childPath(path, i);
      if (i >= a.length) out.push({ path: p, kind: 'added', after: b[i] });
      else if (i >= b.length) out.push({ path: p, kind: 'removed', before: a[i] });
      else diffJson(a[i], b[i], p, out);
    }
  } else if (isObject(a) && isObject(b)) {
    for (const key of Object.keys(a)) {
      const p = childPath(path, key);
      if (!Object.hasOwn(b, key)) out.push({ path: p, kind: 'removed', before: a[key] });
      else diffJson(a[key], b[key], p, out);
    }
    for (const key of Object.keys(b)) if (!Object.hasOwn(a, key)) out.push({ path: childPath(path, key), kind: 'added', after: b[key] });
  } else if (!Object.is(a, b)) {
    out.push({ path, kind: 'changed', before: a, after: b });
  }
  return out;
}

/** Short one-line preview of a JSON value for tables. */
export function preview(value: unknown, max = 80): string {
  const text = value === undefined ? '' : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
