// Regex tester logic: compile with a readable error, list matches and capture groups, and split
// the text into highlighted / plain segments.

export interface RegexMatch {
  index: number;
  end: number;
  text: string;
  groups: (string | undefined)[];
  named: Record<string, string | undefined>;
}

export type RegexResult = { ok: true; matches: RegexMatch[]; limited: boolean } | { ok: false; error: string };

export const MAX_MATCHES = 1000;
const VALID_FLAGS = 'dgimsuvy';

export function compileRegex(pattern: string, flags: string): { ok: true; regex: RegExp } | { ok: false; error: string } {
  for (const f of flags) {
    if (!VALID_FLAGS.includes(f)) return { ok: false, error: `Unknown flag "${f}". Valid flags: ${VALID_FLAGS.split('').join(' ')}.` };
  }
  if (new Set(flags).size !== flags.length) return { ok: false, error: 'A flag is repeated.' };
  if (flags.includes('u') && flags.includes('v')) return { ok: false, error: 'The u and v flags can’t be used together.' };
  try {
    return { ok: true, regex: new RegExp(pattern, flags) };
  } catch (err) {
    return { ok: false, error: String((err as Error).message).replace(/^Invalid regular expression: /, 'Invalid pattern: ') };
  }
}

/** Without the g flag only the first match counts, as in String.prototype.match. */
export function findMatches(pattern: string, flags: string, text: string): RegexResult {
  if (pattern === '') return { ok: true, matches: [], limited: false };
  const compiled = compileRegex(pattern, flags);
  if (!compiled.ok) return compiled;
  const global = flags.includes('g');
  // Iterate with g added; without the user's own g flag only the first match is kept.
  const re = new RegExp(compiled.regex.source, global ? flags : flags + 'g');
  const matches: RegexMatch[] = [];
  let limited = false;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    matches.push({ index: m.index, end: m.index + m[0].length, text: m[0], groups: m.slice(1), named: { ...(m.groups ?? {}) } });
    if (!global) break;
    if (matches.length >= MAX_MATCHES) {
      limited = true;
      break;
    }
    if (m[0] === '') re.lastIndex = m.index + 1; // avoid looping forever on empty matches
  }
  return { ok: true, matches, limited };
}

export interface Segment {
  text: string;
  /** Index into the matches array, or -1 for plain text. */
  match: number;
}

export function highlightSegments(text: string, matches: RegexMatch[]): Segment[] {
  const out: Segment[] = [];
  let pos = 0;
  matches.forEach((m, i) => {
    if (m.index < pos || m.end === m.index) return; // skip overlaps and empty matches
    if (m.index > pos) out.push({ text: text.slice(pos, m.index), match: -1 });
    out.push({ text: text.slice(m.index, m.end), match: i });
    pos = m.end;
  });
  if (pos < text.length) out.push({ text: text.slice(pos), match: -1 });
  return out;
}
