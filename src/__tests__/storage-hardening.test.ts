/**
 * Storage hardening — settings stay finite and bounded through save, through
 * read of corrupt storage, and through a crafted import file.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DEFAULT_SETTINGS } from '../shared/constants';

const store: Record<string, unknown> = {};
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

vi.mock('webextension-polyfill', () => ({
  default: {
    storage: {
      local: {
        get: vi.fn(async (keys: any) => {
          if (keys === null) return clone(store);
          const keyList = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
          const result: Record<string, unknown> = {};
          for (const k of keyList) {
            if (k in store) result[k] = clone(store[k]);
          }
          return result;
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) store[k] = clone(v);
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          const list = typeof keys === 'string' ? [keys] : keys;
          for (const k of list) delete store[k];
        }),
      },
    },
  },
}));

const load = () => import('../shared/storage');

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
});

describe('settings stay finite', () => {
  it('rejects NaN instead of storing it', async () => {
    const { saveSettings } = await load();
    await saveSettings({ minTabCount: 5, graveyardMaxSize: 50 });
    const saved = await saveSettings({ minTabCount: NaN, graveyardMaxSize: NaN });

    expect(saved.minTabCount).toBe(5);
    expect(saved.graveyardMaxSize).toBe(50);
    expect(Number.isNaN(saved.minTabCount)).toBe(false);
  });

  it('rejects Infinity and non-numeric strings', async () => {
    const { saveSettings } = await load();
    const saved = await saveSettings({
      minTabCount: Infinity as number,
      graveyardMaxSize: 'many' as unknown as number,
      timeoutMinutes: 'soon' as unknown as number,
    });

    expect(saved.minTabCount).toBe(DEFAULT_SETTINGS.minTabCount);
    expect(saved.graveyardMaxSize).toBe(DEFAULT_SETTINGS.graveyardMaxSize);
    expect(saved.timeoutMinutes).toBe(DEFAULT_SETTINGS.timeoutMinutes);
  });

  it('keeps an explicit zero while still clamping the ceiling', async () => {
    const { saveSettings } = await load();
    const zero = await saveSettings({ minTabCount: 0, graveyardMaxSize: 0 });
    expect(zero.minTabCount).toBe(0);
    expect(zero.graveyardMaxSize).toBe(0);

    const huge = await saveSettings({ minTabCount: 10_000, graveyardMaxSize: 10_000_000 });
    expect(huge.minTabCount).toBe(100);
    expect(huge.graveyardMaxSize).toBe(10_000);
  });

  it('clamps the timeout and retention into range', async () => {
    const { saveSettings } = await load();
    const low = await saveSettings({ timeoutMinutes: -5, graveyardRetentionDays: -1 });
    expect(low.timeoutMinutes).toBeGreaterThanOrEqual(1);
    expect(low.graveyardRetentionDays).toBe(0);

    const high = await saveSettings({ graveyardRetentionDays: 99_999 });
    expect(high.graveyardRetentionDays).toBe(365);
  });

  it('heals corrupt storage on read', async () => {
    const { getSettings } = await load();
    store.settings = {
      ...DEFAULT_SETTINGS,
      timeoutMinutes: NaN,
      minTabCount: 'lots',
      graveyardMaxSize: Infinity,
      whitelistedDomains: 'not-an-array',
    };

    const read = await getSettings();
    expect(read.timeoutMinutes).toBe(DEFAULT_SETTINGS.timeoutMinutes);
    expect(read.minTabCount).toBe(DEFAULT_SETTINGS.minTabCount);
    expect(read.graveyardMaxSize).toBe(DEFAULT_SETTINGS.graveyardMaxSize);
    expect(read.whitelistedDomains).toEqual([]);
  });
});

describe('graveyard import', () => {
  it('drops entries whose closedAt overflows to Infinity', async () => {
    const { importData } = await load();
    // JSON.parse('1e400') is Infinity, and typeof Infinity === 'number'.
    const payload = `{"graveyard":[
      {"id":"a","url":"https://a.example","title":"A","closedAt":1e400},
      {"id":"b","url":"https://b.example","title":"B","closedAt":123}
    ]}`;

    await importData(payload);

    const saved = store.graveyard as Array<{ id: string }>;
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe('b');
  });

  it('drops an empty url and regenerates a missing or oversized id', async () => {
    const { importData } = await load();
    const payload = `{"graveyard":[
      {"id":"","url":"https://ok.example","title":"Ok","closedAt":1},
      {"id":"${'x'.repeat(200)}","url":"https://ok2.example","title":"Ok2","closedAt":2},
      {"id":"c","url":"","title":"No url","closedAt":3}
    ]}`;

    await importData(payload);

    const saved = store.graveyard as Array<{ id: string; url: string }>;
    expect(saved).toHaveLength(2);
    expect(saved.every(e => e.id.length > 0 && e.id.length <= 128)).toBe(true);
    expect(saved.every(e => e.url.length > 0)).toBe(true);
  });
});
