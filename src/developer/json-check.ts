// JSON validation with a precise error location. JSON.parse decides validity; when it fails, a
// small strict scanner finds where and why, because V8's messages don't always include a
// position. Pure: used by the request builder and by the JSON Tools tab.

export interface JsonError {
  message: string;
  /** 0-based offset into the text. */
  position: number;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
}

export type JsonCheck = { ok: true; value: unknown } | { ok: false; error: JsonError };

export function lineAndColumn(text: string, position: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, Math.min(position, text.length)));
  const lines = before.split('\n');
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

class ScanError extends Error {
  constructor(
    message: string,
    readonly position: number,
  ) {
    super(message);
  }
}

const describe = (ch: string | undefined): string =>
  ch === undefined ? 'end of input' : ch === '\n' ? 'line break' : ch.trim() === '' ? 'whitespace' : `'${ch}'`;

const NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** Returns the first syntax error in `text`, or null if the scanner considers it valid JSON. */
export function scanJson(text: string): { message: string; position: number } | null {
  let i = 0;
  const n = text.length;
  const fail = (message: string, at = i): never => {
    throw new ScanError(message, at);
  };
  const ws = () => {
    while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++;
  };

  const string = () => {
    const start = i;
    i++; // opening quote
    while (i < n) {
      const ch = text[i];
      if (ch === '"') {
        i++;
        return;
      }
      if (ch === '\\') {
        const esc = text[i + 1];
        if (esc === undefined) break;
        if ('"\\/bfnrt'.includes(esc)) i += 2;
        else if (esc === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) fail('Invalid \\u escape: expected 4 hex digits');
          i += 6;
        } else fail(`Invalid escape sequence '\\${esc}'`);
        continue;
      }
      if (ch.charCodeAt(0) < 0x20) fail(ch === '\n' ? 'Line break inside a string (use \\n)' : 'Control character inside a string');
      i++;
    }
    fail('Unterminated string: missing closing "', start);
  };

  const value = (): void => {
    ws();
    const ch = text[i];
    if (ch === undefined) fail('Unexpected end of input: expected a value');
    if (ch === '{') return object();
    if (ch === '[') return array();
    if (ch === '"') return string();
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      NUMBER_RE.lastIndex = i;
      const m = NUMBER_RE.exec(text);
      if (!m) fail('Invalid number');
      i += m![0].length;
      return;
    }
    for (const word of ['true', 'false', 'null']) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return;
      }
    }
    if (ch === "'") fail('Strings must use double quotes');
    fail(`Unexpected ${describe(ch)}: expected a value`);
  };

  const object = () => {
    i++; // {
    ws();
    if (text[i] === '}') {
      i++;
      return;
    }
    for (;;) {
      ws();
      if (text[i] === '}') fail('Trailing comma before }');
      if (text[i] !== '"') fail(text[i] === "'" ? 'Property names must use double quotes' : `Expected a property name in double quotes, found ${describe(text[i])}`);
      string();
      ws();
      if (text[i] !== ':') fail(`Expected ':' after the property name, found ${describe(text[i])}`);
      i++;
      value();
      ws();
      if (text[i] === ',') {
        i++;
        continue;
      }
      if (text[i] === '}') {
        i++;
        return;
      }
      fail(`Expected ',' or '}' after a property value, found ${describe(text[i])}`);
    }
  };

  const array = () => {
    i++; // [
    ws();
    if (text[i] === ']') {
      i++;
      return;
    }
    for (;;) {
      ws();
      if (text[i] === ']') fail('Trailing comma before ]');
      value();
      ws();
      if (text[i] === ',') {
        i++;
        continue;
      }
      if (text[i] === ']') {
        i++;
        return;
      }
      fail(`Expected ',' or ']' after an array item, found ${describe(text[i])}`);
    }
  };

  try {
    ws();
    if (i >= n) fail('Empty input: nothing to parse');
    value();
    ws();
    if (i < n) fail(`Unexpected ${describe(text[i])} after the end of the JSON value`);
    return null;
  } catch (err) {
    if (err instanceof ScanError) return { message: err.message, position: err.position };
    return null; // e.g. stack overflow on absurd nesting: fall back to JSON.parse's message
  }
}

export function checkJson(text: string): JsonCheck {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    const scanned = scanJson(text);
    const fallbackPos = Number(/position (\d+)/.exec(String((err as Error)?.message))?.[1] ?? 0);
    const message = scanned?.message ?? String((err as Error)?.message ?? 'Invalid JSON');
    const position = scanned?.position ?? fallbackPos;
    return { ok: false, error: { message, position, ...lineAndColumn(text, position) } };
  }
}

export const formatJsonError = (e: JsonError): string => `Line ${e.line}, column ${e.column}: ${e.message}`;
