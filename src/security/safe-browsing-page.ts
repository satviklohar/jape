// The red "Deceptive site ahead" / "Dangerous site" page shown instead of a page Google Safe
// Browsing lists. Pure: see https-interstitial.ts for how the page is built and recognised.

import { escapeHtml, renderInterstitial } from './https-interstitial';
import type { ThreatType } from './safe-browsing';

const WARNING_ICON =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';

const THREAT_LABEL: Record<ThreatType, string> = {
  SOCIAL_ENGINEERING: 'a phishing (deceptive) site',
  MALWARE: 'a malware site',
  UNWANTED_SOFTWARE: 'a site that spreads unwanted software',
  POTENTIALLY_HARMFUL_APPLICATION: 'a site that spreads potentially harmful apps',
};

export function threatCopy(type: ThreatType, host: string): { title: string; text: string } {
  const h = `<strong>${escapeHtml(host)}</strong>`;
  switch (type) {
    case 'SOCIAL_ENGINEERING':
      return {
        title: 'Deceptive site ahead',
        text: `Attackers on ${h} may trick you into doing something dangerous, like installing software or revealing personal information such as passwords, phone numbers or credit card details.`,
      };
    case 'MALWARE':
      return { title: 'Dangerous site', text: `${h} may try to install dangerous programs on your Mac that steal or delete your information.` };
    case 'UNWANTED_SOFTWARE':
      return {
        title: 'The site ahead contains harmful programs',
        text: `${h} may try to trick you into installing programs that get in the way of your browsing — for example by changing your homepage or showing extra ads on sites you visit.`,
      };
    case 'POTENTIALLY_HARMFUL_APPLICATION':
      return { title: 'The site ahead contains harmful apps', text: `${h} may try to trick you into installing apps that harm your device or steal your data.` };
  }
}

export function buildSafeBrowsingInterstitial(opts: { nonce: string; url: string; host: string; threat: ThreatType }): string {
  const { title, text } = threatCopy(opts.threat, opts.host);
  const target = /^https?:\/\//i.test(opts.url) ? opts.url : '';
  const report = target ? `https://transparencyreport.google.com/safe-browsing/search?url=${encodeURIComponent(target)}` : '';
  const body = `
  <h1>${escapeHtml(title)}</h1>
  <p>${text}</p>
  <p class="hint"><strong>Use the Back button to leave this page</strong>, or close the tab. Jape has stopped loading this page.</p>
  <p class="small">Google Safe Browsing lists this address as ${THREAT_LABEL[opts.threat]}.${report ? ` <a href="${escapeHtml(report)}">See Google's report</a>.` : ''} Lists can be wrong; if you trust this site, you can still open it.</p>
  <div class="actions"><span class="quiet">Advisory provided by Google</span>${target ? `<a class="quiet" href="${escapeHtml(target)}">Continue anyway (dangerous)</a>` : ''}</div>`;
  return renderInterstitial({ kind: 'sb', nonce: opts.nonce, target, host: opts.host, tone: 'danger', title, icon: WARNING_ICON, body });
}
