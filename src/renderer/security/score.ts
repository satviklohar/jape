import type { SbStatus } from './api';

// The Security Center's "N of M protections on". Pure, so it's tested (tests/security-center.test.ts).
// Only things that can be switched off count; site permission prompts are always on and shown apart.

export type ProtectionId = 'adblock' | 'https' | '3pc' | 'gpc' | 'sb' | 'dl';
export type ProtectionState = 'on' | 'off' | 'setup' | 'unavailable' | 'loading';

export const PROTECTION_SETTINGS: Record<ProtectionId, string> = {
  adblock: 'adblock',
  https: 'httpsOnly',
  '3pc': 'blockThirdPartyCookies',
  gpc: 'globalPrivacyControl',
  sb: 'safeBrowsing',
  dl: 'downloadWarnings',
};

export interface Score {
  states: Record<ProtectionId, ProtectionState>;
  on: number;
  total: number;
}

/**
 * Safe Browsing is only "on" when the setting is on *and* the navigation guard reports it
 * configured and enabled — a switched-on setting without an API key protects nothing.
 */
export function scoreProtections(settings: Record<string, unknown>, sb: { data: SbStatus | null; error: unknown; loading: boolean }): Score {
  const states = {} as Record<ProtectionId, ProtectionState>;
  for (const [id, key] of Object.entries(PROTECTION_SETTINGS) as [ProtectionId, string][]) states[id] = settings[key] === true ? 'on' : 'off';
  if (sb.data) states.sb = !sb.data.configured ? 'setup' : sb.data.enabled && settings.safeBrowsing === true ? 'on' : 'off';
  else states.sb = sb.error ? 'unavailable' : 'loading';
  const values = Object.values(states);
  return { states, on: values.filter((s) => s === 'on').length, total: values.length };
}
