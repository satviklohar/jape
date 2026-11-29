import { describe, expect, it } from 'vitest';
import { applySettingsPatch, createSettingsStore, DEFAULT_SETTINGS } from '../src/settings/settings';
import { memoryDb } from './helpers';

describe('settings', () => {
  it('applies valid values and ignores everything else', () => {
    const next = applySettingsPatch({ ...DEFAULT_SETTINGS }, { theme: 'dark', accent: 'neon', searchEngine: 'bing', adblock: 'yes', bogus: 1 });
    expect(next).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', searchEngine: 'bing' });
    expect(applySettingsPatch({ ...DEFAULT_SETTINGS, theme: 'dark' }, { theme: null }).theme).toBeNull();
    expect(applySettingsPatch({ ...DEFAULT_SETTINGS }, 'junk')).toEqual(DEFAULT_SETTINGS);
  });

  it('persists, reports changed keys, and re-validates stored data', () => {
    const { kv } = memoryDb();
    const store = createSettingsStore(kv);
    expect(store.update({ adblock: false, accent: 'ocean' }).changed).toEqual(['adblock']);
    expect(createSettingsStore(kv).get().adblock).toBe(false);

    kv.set('settings', { accent: 'hacked', restoreTabs: false });
    expect(createSettingsStore(kv).get()).toEqual({ ...DEFAULT_SETTINGS, restoreTabs: false });
  });
});
