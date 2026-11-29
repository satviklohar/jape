import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Card, Field } from '../components';
import { parseColor, toHex, toHslString, toRgbString } from './lib/color';
import { base64Decode, base64Encode, hashText, urlDecode, urlEncode, uuidv4, type UrlMode } from './lib/encoding';
import { formatRelative, parseTimestamp } from './lib/time';
import { findMatches, highlightSegments } from './lib/regex';
import { decodeJwt } from './lib/jwt';
import { CopyButton, Segmented } from './shared';

/** Runs `fn` and returns its value or the error message, so a card can show either. */
function attempt<T>(fn: () => T): { value: T; error: null } | { value: null; error: string } {
  try {
    return { value: fn(), error: null };
  } catch (err) {
    return { value: null, error: err instanceof Error ? err.message : String(err) };
  }
}

function Output({ value, error, label = 'Result', empty = 'The result shows here.' }: { value: string | null; error: string | null; label?: string; empty?: string }) {
  if (error) return <p className="wk-error">{error}</p>;
  return (
    <div className="wk-stack dev-gap-6">
      <div className="wk-row">
        <span className="wk-label">{label}</span>
        <span className="wk-spacer" />
        <CopyButton text={value ?? ''} />
      </div>
      <pre className="wk-pre dev-out">{value || <span className="wk-muted">{empty}</span>}</pre>
    </div>
  );
}

function ValueRow({ label, value }: { label: string; value: string }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      <td className="wk-mono dev-break">{value}</td>
      <td className="num">
        <CopyButton text={value} />
      </td>
    </tr>
  );
}

function Base64Card() {
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<'encode' | 'decode'>('encode');
  const [urlSafe, setUrlSafe] = useState(false);
  const out = useMemo(() => (input ? attempt(() => (mode === 'encode' ? base64Encode(input, urlSafe) : base64Decode(input))) : { value: '', error: null }), [input, mode, urlSafe]);
  return (
    <Card title="Base64" actions={<Segmented label="Direction" value={mode} onChange={setMode} options={[{ id: 'encode', label: 'Encode' }, { id: 'decode', label: 'Decode' }]} />}>
      <div className="wk-stack">
        <textarea className="wk-textarea code" value={input} onChange={(e) => setInput(e.target.value)} placeholder={mode === 'encode' ? 'Text to encode (UTF-8)' : 'Base64 or Base64URL to decode'} spellCheck={false} aria-label="Base64 input" />
        <div className="wk-row">
          {mode === 'encode' ? (
            <label className="wk-check wk-small">
              <input type="checkbox" checked={urlSafe} onChange={(e) => setUrlSafe(e.target.checked)} /> URL-safe (Base64URL, no padding)
            </label>
          ) : (
            <span className="wk-muted wk-small">Standard and URL-safe input are both accepted.</span>
          )}
          <span className="wk-spacer" />
          <button className="wk-btn small ghost" disabled={!out.value} onClick={() => { setInput(out.value ?? ''); setMode(mode === 'encode' ? 'decode' : 'encode'); }}>
            Use result as input
          </button>
        </div>
        <Output {...out} />
      </div>
    </Card>
  );
}

function UrlCard() {
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<'encode' | 'decode'>('encode');
  const [scope, setScope] = useState<UrlMode>('component');
  const [plus, setPlus] = useState(true);
  const out = useMemo(() => (input ? attempt(() => (mode === 'encode' ? urlEncode(input, scope) : urlDecode(input, scope, plus))) : { value: '', error: null }), [input, mode, scope, plus]);
  return (
    <Card title="URL encode / decode" actions={<Segmented label="Direction" value={mode} onChange={setMode} options={[{ id: 'encode', label: 'Encode' }, { id: 'decode', label: 'Decode' }]} />}>
      <div className="wk-stack">
        <textarea className="wk-textarea code" value={input} onChange={(e) => setInput(e.target.value)} placeholder={mode === 'encode' ? 'a value & more / é' : 'a%20value%20%26%20more'} spellCheck={false} aria-label="URL input" />
        <div className="wk-row">
          <Segmented
            label="Scope"
            value={scope}
            onChange={setScope}
            options={[
              { id: 'component', label: 'Component' },
              { id: 'uri', label: 'Whole URL' },
            ]}
          />
          {mode === 'decode' && (
            <label className="wk-check wk-small">
              <input type="checkbox" checked={plus} onChange={(e) => setPlus(e.target.checked)} /> Treat + as space
            </label>
          )}
        </div>
        <p className="wk-muted wk-small">
          {scope === 'component' ? 'Component encodes every reserved character (: / ? & = #), for a single query value or path segment.' : 'Whole URL keeps the URL structure (: / ? & = #) and only encodes spaces and non-ASCII characters.'}
        </p>
        <Output {...out} />
      </div>
    </Card>
  );
}

function TimestampCard() {
  const [input, setInput] = useState(() => String(Math.floor(Date.now() / 1000)));
  const [now, setNow] = useState(Date.now());
  // Keeps "relative" fresh while the card is on screen.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(t);
  }, []);
  const out = useMemo(() => attempt(() => parseTimestamp(input, now)), [input, now]);
  return (
    <Card
      title="Unix timestamp"
      actions={
        <button className="wk-btn small" onClick={() => { setNow(Date.now()); setInput(String(Math.floor(Date.now() / 1000))); }}>
          Now
        </button>
      }
    >
      <div className="wk-stack">
        <input className="wk-input code" value={input} onChange={(e) => setInput(e.target.value)} placeholder="1700000000, 1700000000000 or 2024-05-01T12:00:00Z" aria-label="Timestamp or date" spellCheck={false} />
        {out.error ? (
          <p className="wk-error">{out.error}</p>
        ) : (
          out.value && (
            <>
              <span className="wk-muted wk-small">Read as {out.value.readAs === 'date' ? 'a date' : `Unix ${out.value.readAs}`}</span>
              <table className="wk-table dev-kv-table">
                <tbody>
                  <ValueRow label="Seconds" value={String(out.value.seconds)} />
                  <ValueRow label="Milliseconds" value={String(out.value.ms)} />
                  <ValueRow label="ISO 8601 (UTC)" value={out.value.iso} />
                  <ValueRow label="Local time" value={out.value.local} />
                  <ValueRow label="Relative" value={formatRelative(out.value.ms, now)} />
                </tbody>
              </table>
            </>
          )
        )}
      </div>
    </Card>
  );
}

function UuidCard() {
  const [count, setCount] = useState('5');
  const [ids, setIds] = useState<string[]>(() => Array.from({ length: 5 }, () => uuidv4()));
  const n = Number(count);
  const valid = Number.isInteger(n) && n >= 1 && n <= 100;
  const generate = () => valid && setIds(Array.from({ length: n }, () => uuidv4()));
  return (
    <Card title="UUID v4" actions={<CopyButton text={ids.join('\n')} label="Copy all" what={`Copied ${ids.length} UUID${ids.length === 1 ? '' : 's'}`} />}>
      <div className="wk-stack">
        <div className="wk-row">
          <Field label="How many (1–100)">
            <input className="wk-input dev-num" type="number" min={1} max={100} value={count} onChange={(e) => setCount(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && generate()} />
          </Field>
          <button className="wk-btn primary dev-self-end" onClick={generate} disabled={!valid}>
            Generate
          </button>
        </div>
        {!valid && <p className="wk-error">Choose a whole number from 1 to 100.</p>}
        <pre className="wk-pre dev-out dev-uuid-list">{ids.join('\n')}</pre>
      </div>
    </Card>
  );
}

function RegexCard() {
  const [pattern, setPattern] = useState('(\\w+)@(\\w+)\\.com');
  const [flags, setFlags] = useState('g');
  const [text, setText] = useState('Contact ann@example.com or bob@test.com');
  const dText = useDeferredValue(text);
  const dPattern = useDeferredValue(pattern);
  const result = useMemo(() => findMatches(dPattern, flags, dText), [dPattern, flags, dText]);
  const segments = useMemo(() => (result.ok ? highlightSegments(dText, result.matches) : []), [result, dText]);
  const groupCount = result.ok ? Math.max(0, ...result.matches.map((m) => m.groups.length)) : 0;
  const names = result.ok ? [...new Set(result.matches.flatMap((m) => Object.keys(m.named)))] : [];

  return (
    <Card title="Regex tester" className="dev-span">
      <div className="wk-stack">
        <div className="dev-regex-bar">
          <span className="wk-mono wk-muted">/</span>
          <input className="wk-input code" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="pattern" aria-label="Pattern" spellCheck={false} />
          <span className="wk-mono wk-muted">/</span>
          <input className="wk-input code dev-flags" value={flags} onChange={(e) => setFlags(e.target.value.trim())} placeholder="flags" aria-label="Flags" spellCheck={false} title="d g i m s u v y" />
        </div>
        <textarea className="wk-textarea code" value={text} onChange={(e) => setText(e.target.value)} placeholder="Test text" spellCheck={false} aria-label="Test text" />
        {!result.ok ? (
          <p className="wk-error">{result.error}</p>
        ) : (
          <>
            <div className="wk-row wk-small">
              <span className={`wk-badge ${result.matches.length ? 'green' : ''}`}>
                {result.matches.length} match{result.matches.length === 1 ? '' : 'es'}
                {result.limited ? ' (limit reached)' : ''}
              </span>
              {!flags.includes('g') && result.matches.length > 0 && <span className="wk-muted">Without the g flag only the first match is found.</span>}
            </div>
            {dText && (
              <pre className="wk-pre dev-highlight">
                {segments.map((s, i) => (s.match < 0 ? <span key={i}>{s.text}</span> : <mark key={i} className={`dev-mark ${s.match % 2 ? 'alt' : ''}`} title={`Match ${s.match + 1}`}>{s.text}</mark>))}
              </pre>
            )}
            {result.matches.length > 0 && (
              <div className="dev-scroll">
                <table className="wk-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Index</th>
                      <th>Match</th>
                      {Array.from({ length: groupCount }, (_, i) => (
                        <th key={i}>Group {i + 1}</th>
                      ))}
                      {names.map((n) => (
                        <th key={n}>&lt;{n}&gt;</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.matches.slice(0, 200).map((m, i) => (
                      <tr key={i}>
                        <td className="num">{i + 1}</td>
                        <td className="num">{m.index}</td>
                        <td className="wk-mono dev-break">{m.text === '' ? <span className="wk-muted">(empty)</span> : m.text}</td>
                        {Array.from({ length: groupCount }, (_, g) => (
                          <td key={g} className="wk-mono dev-break">
                            {m.groups[g] ?? <span className="wk-muted">–</span>}
                          </td>
                        ))}
                        {names.map((n) => (
                          <td key={n} className="wk-mono dev-break">
                            {m.named[n] ?? <span className="wk-muted">–</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {result.matches.length > 200 && <p className="wk-muted wk-small">Showing the first 200 matches in the table.</p>}
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

function JwtCard() {
  const [token, setToken] = useState('');
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const out = useMemo(() => (token.trim() ? attempt(() => decodeJwt(token, now)) : null), [token, now]);
  const when = (ms: number | null) => (ms === null ? null : `${new Date(ms).toLocaleString()} (${formatRelative(ms, now)})`);
  return (
    <Card title="JWT decoder" className="dev-span">
      <div className="wk-stack">
        <textarea className="wk-textarea code" value={token} onChange={(e) => setToken(e.target.value)} placeholder="eyJhbGciOi…" spellCheck={false} aria-label="JWT" />
        <p className="wk-note">The signature is not verified: this only decodes the token. Don't trust its contents without checking the signature on your server.</p>
        {out?.error && <p className="wk-error">{out.error}</p>}
        {out?.value && (
          <>
            <div className="wk-row wk-small">
              {out.value.expired === null ? (
                <span className="wk-badge">No expiry (exp) claim</span>
              ) : out.value.expired ? (
                <span className="wk-badge red">Expired {when(out.value.expiresAt)}</span>
              ) : (
                <span className="wk-badge green">Valid until {when(out.value.expiresAt)}</span>
              )}
              {out.value.issuedAt !== null && <span className="wk-muted">Issued {when(out.value.issuedAt)}</span>}
              {out.value.notBefore !== null && out.value.notBefore > now && <span className="wk-badge amber">Not valid before {when(out.value.notBefore)}</span>}
            </div>
            <div className="wk-grid two">
              <Output label="Header" value={JSON.stringify(out.value.header, null, 2)} error={null} />
              <Output label="Payload" value={JSON.stringify(out.value.payload, null, 2)} error={null} />
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function ColorCard() {
  const [input, setInput] = useState('#3b82f6');
  const out = useMemo(() => attempt(() => parseColor(input)), [input]);
  const c = out.value;
  return (
    <Card title="Colour converter">
      <div className="wk-stack">
        <div className="wk-row">
          <input
            type="color"
            className="dev-color-input"
            value={c ? toHex({ ...c, a: 1 }) : '#000000'}
            onChange={(e) => setInput(e.target.value)}
            aria-label="Pick a colour"
          />
          <input className="wk-input code dev-grow" value={input} onChange={(e) => setInput(e.target.value)} placeholder="#3b82f6, rgb(59 130 246), hsl(217 91% 60%)" aria-label="Colour" spellCheck={false} />
        </div>
        {out.error ? (
          <p className="wk-error">{out.error}</p>
        ) : (
          c && (
            <>
              <div className="dev-swatch" style={{ background: toRgbString(c) }} aria-hidden="true" />
              <table className="wk-table dev-kv-table">
                <tbody>
                  <ValueRow label="Hex" value={toHex(c)} />
                  <ValueRow label="RGB" value={toRgbString(c)} />
                  <ValueRow label="HSL" value={toHslString(c)} />
                </tbody>
              </table>
            </>
          )
        )}
      </div>
    </Card>
  );
}

function HashCard() {
  const [text, setText] = useState('');
  const deferred = useDeferredValue(text);
  const [hashes, setHashes] = useState<{ sha256: string; sha1: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([hashText(deferred, 'SHA-256'), hashText(deferred, 'SHA-1')])
      .then(([sha256, sha1]) => live && (setHashes({ sha256, sha1 }), setError(null)))
      .catch((err) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, [deferred]);
  return (
    <Card title="SHA hash">
      <div className="wk-stack">
        <textarea className="wk-textarea code" value={text} onChange={(e) => setText(e.target.value)} placeholder="Text to hash (UTF-8)" spellCheck={false} aria-label="Text to hash" />
        {error ? (
          <p className="wk-error">{error}</p>
        ) : (
          hashes && (
            <table className="wk-table dev-kv-table">
              <tbody>
                <ValueRow label="SHA-256" value={hashes.sha256} />
                <ValueRow label="SHA-1" value={hashes.sha1} />
              </tbody>
            </table>
          )
        )}
        {!text && <span className="wk-muted wk-small">Showing the hashes of empty text.</span>}
      </div>
    </Card>
  );
}

export function Utilities() {
  return (
    <div className="wk-grid two dev-utils">
      <Base64Card />
      <UrlCard />
      <TimestampCard />
      <UuidCard />
      <RegexCard />
      <JwtCard />
      <ColorCard />
      <HashCard />
    </div>
  );
}
