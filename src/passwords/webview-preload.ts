/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// Password capture and autofill inside web pages. Registered as a session preload for Jape's
// (non-private) web sessions by passwords-ipc.ts and runs only in top-level documents.
//
// Security rules for this file:
//  - It runs in Electron's isolated world (contextIsolation), so the page's JavaScript can't see
//    its variables or `ipcRenderer`. It must never use contextBridge or put anything on `window`.
//  - It's a sandboxed preload: it can only require('electron'), so it imports nothing else (the
//    channel names below must match page-bridge.ts).
//  - It only reads login fields when the user submits them (trusted events) and only fills fields
//    that are visible, in the top-level document, when main says the origin matches.

import { ipcRenderer } from 'electron';

const CH = { form: 'jape-pw:form', submit: 'jape-pw:submit', gone: 'jape-pw:gone', fill: 'jape-pw:fill' } as const;
/** Autofill requests per document, so a page that keeps re-creating forms can't loop. */
const MAX_FORM_REPORTS = 6;

interface LoginForm {
  scope: ParentNode;
  username: HTMLInputElement | null;
  password: HTMLInputElement;
}

const TEXT_TYPES = new Set(['text', 'email', 'tel', 'url']);
const isTextual = (el: HTMLInputElement) => TEXT_TYPES.has(el.type) && !/one-time-code|search/i.test(el.autocomplete);
const looksLikeUsername = (el: HTMLInputElement) => /\b(username|email)\b/i.test(el.autocomplete);

function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return false;
  return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}

const usable = (el: HTMLInputElement) => !el.disabled && !el.readOnly && isVisible(el);
const passwordFields = (scope: ParentNode) => [...scope.querySelectorAll<HTMLInputElement>('input[type="password"]')];

/** The username field for a password field: the last text field before it in the same form. */
function usernameFor(scope: ParentNode, password: HTMLInputElement, includeHidden: boolean): HTMLInputElement | null {
  const inputs = [...scope.querySelectorAll<HTMLInputElement>('input')];
  const before = inputs.slice(0, Math.max(0, inputs.indexOf(password))).filter(isTextual);
  const visible = before.filter(usable);
  return (
    visible.filter(looksLikeUsername).pop() ??
    visible.pop() ??
    // "Username first" flows (password on a second step) often keep the username in a hidden field.
    (includeHidden ? before.filter(looksLikeUsername).pop() ?? null : null)
  );
}

const scopeOf = (el: HTMLInputElement): ParentNode => el.form ?? document;

/** Visible forms with exactly one password field that isn't a "new password" field. */
function findLoginForms(): LoginForm[] {
  const forms: LoginForm[] = [];
  const seen = new Set<ParentNode>();
  for (const password of passwordFields(document)) {
    const scope = scopeOf(password);
    if (seen.has(scope)) continue;
    seen.add(scope);
    const visible = passwordFields(scope).filter(usable);
    if (visible.length !== 1 || visible[0].autocomplete === 'new-password') continue;
    forms.push({ scope, password: visible[0], username: usernameFor(scope, visible[0], false) });
  }
  return forms;
}

/** Reads what the user is submitting from a form (login, sign-up or change-password). */
function readCredentials(scope: ParentNode): { username: string; password: string; field: HTMLInputElement } | null {
  const fields = passwordFields(scope).filter((f) => f.value && isVisible(f));
  let field: HTMLInputElement | undefined;
  if (fields.length === 1) field = fields[0];
  else if (fields.length === 2) field = fields[1]; // new + confirm, or old + new: the second is the one to keep
  else if (fields.length === 3 && fields[1].value === fields[2].value) field = fields[1]; // old, new, confirm
  if (!field) return null;
  const password = field.value;
  if (password.length > 1024) return null;
  const username = (usernameFor(scope, fields[0], true)?.value ?? '').trim().slice(0, 512);
  return { username, password, field };
}

// ---------- capture ----------

let watch: ReturnType<typeof setInterval> | null = null;

function capture(scope: ParentNode): void {
  const creds = readCredentials(scope);
  if (!creds) return;
  ipcRenderer.send(CH.submit, { username: creds.username, password: creds.password });
  // Single-page apps log in without navigating: tell main when the password field goes away.
  if (watch) clearInterval(watch);
  const started = Date.now();
  watch = setInterval(() => {
    if (!creds.field.isConnected || !isVisible(creds.field)) {
      ipcRenderer.send(CH.gone);
    } else if (Date.now() - started < 15000) return;
    clearInterval(watch!);
    watch = null;
  }, 400);
}

/** The form a button or field belongs to, if it holds a filled-in password. */
function loginScopeFor(el: Element): ParentNode | null {
  const form = el.closest('form');
  if (form) return passwordFields(form).some((f) => f.value) ? form : null;
  // Form-less pages: only when there's a single filled password field on the page.
  const filled = passwordFields(document).filter((f) => f.value && isVisible(f));
  return filled.length === 1 ? scopeOf(filled[0]) : null;
}

const NOT_SUBMIT = /show|hide|reveal|view|toggle|forgot|reset|cancel|back|close|help/i;

document.addEventListener(
  'submit',
  (e) => {
    if (e.isTrusted && e.target instanceof HTMLFormElement) capture(e.target);
  },
  true,
);

// Logins done in JavaScript (no form submit): a click on the button that sends them…
document.addEventListener(
  'click',
  (e) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    const button = e.target.closest('button, input[type="submit"], input[type="button"], [role="button"]');
    if (!button) return;
    const label = `${button.textContent ?? ''} ${button.getAttribute('aria-label') ?? ''} ${button.getAttribute('title') ?? ''}`;
    if ((button as HTMLButtonElement).type === 'submit' && button.closest('form')) return; // the submit event covers it
    if (NOT_SUBMIT.test(label)) return;
    const scope = loginScopeFor(button);
    if (scope) capture(scope);
  },
  true,
);

// …or Enter in one of its fields.
document.addEventListener(
  'keydown',
  (e) => {
    if (!e.isTrusted || e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
    // A form with a submit button fires 'submit' on Enter; one without relies on page scripts.
    const form = e.target.form;
    if (form?.querySelector('button:not([type="button"]):not([type="reset"]), input[type="submit"], input[type="image"]')) return;
    const scope = loginScopeFor(e.target);
    if (scope) capture(scope);
  },
  true,
);

// ---------- autofill ----------

const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;

/** Sets a value the way typing would, so frameworks (React, Vue…) notice the change. */
function setValue(el: HTMLInputElement, value: string): void {
  nativeValue.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

interface FillData {
  origin: string;
  username: string;
  password: string;
}

function isFillData(v: unknown): v is FillData {
  const d = v as FillData | null;
  return !!d && typeof d.origin === 'string' && typeof d.username === 'string' && typeof d.password === 'string';
}

function fill(form: LoginForm, data: FillData, overwrite: boolean): boolean {
  // Main already checked the origin; check again in case the page changed in the meantime.
  if (data.origin !== location.origin || window.top !== window) return false;
  if (!usable(form.password)) return false;
  if (!overwrite && (form.password.value || (form.username?.value && form.username.value !== data.username))) return false;
  if (form.username && data.username && (overwrite || !form.username.value)) setValue(form.username, data.username);
  setValue(form.password, data.password);
  return true;
}

const reported = new WeakSet<HTMLInputElement>();
let reports = 0;

async function checkForms(): Promise<void> {
  if (reports >= MAX_FORM_REPORTS) return;
  // Cheap check first: most mutations don't add a password field.
  if (passwordFields(document).every((f) => reported.has(f))) return;
  for (const form of findLoginForms()) {
    if (reported.has(form.password)) continue;
    reported.add(form.password);
    if (++reports > MAX_FORM_REPORTS) return;
    let data: unknown;
    try {
      data = await ipcRenderer.invoke(CH.form);
    } catch {
      return;
    }
    if (isFillData(data)) fill(form, data, false);
  }
}

let pending: ReturnType<typeof setTimeout> | null = null;
const scheduleCheck = () => {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    void checkForms();
  }, 300);
};

function start(): void {
  scheduleCheck();
  // Login forms that appear later (single-page apps, dialogs).
  new MutationObserver(scheduleCheck).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'style', 'class', 'hidden'] });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();

// "Fill" chosen in Jape's Passwords screen.
ipcRenderer.on(CH.fill, (_event, data: unknown) => {
  if (!isFillData(data)) return;
  const form = findLoginForms()[0];
  if (form) fill(form, data, true);
});
