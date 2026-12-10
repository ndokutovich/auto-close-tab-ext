/**
 * Stash current tab: close a tab into the graveyard on demand, on the same
 * path as an expiry, with the same undo notification.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  tabsGet: vi.fn(),
  tabsRemove: vi.fn(),
  buryTab: vi.fn(),
  notificationCreate: vi.fn(),
}));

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
    tabs: { get: m.tabsGet, remove: m.tabsRemove },
    runtime: { getURL: (path: string) => `chrome-extension://self/${path}` },
    notifications: { create: m.notificationCreate, clear: vi.fn(async () => {}) },
    alarms: { create: vi.fn(), clear: vi.fn(async () => {}) },
    action: { setBadgeText: vi.fn(async () => {}), setBadgeBackgroundColor: vi.fn(async () => {}) },
    i18n: { getMessage: (key: string) => key },
  },
}));

vi.mock('../background/tab-tracker', () => ({
  ensureReady: vi.fn(async () => {}),
  getAllTrackedTabIds: vi.fn(() => []),
  getLastAccessed: vi.fn(),
  getStage: vi.fn(),
  setStage: vi.fn(),
  flush: vi.fn(async () => {}),
  isPaused: vi.fn(() => false),
  isSessionLive: vi.fn(() => true),
  classifyLiveIfGraceElapsed: vi.fn(),
  getVisitedTabIds: vi.fn(() => []),
}));

vi.mock('../background/graveyard', () => ({
  buryTab: m.buryTab,
  restoreTab: vi.fn(async () => {}),
  removeEntry: vi.fn(async () => {}),
  pruneExpiredEntries: vi.fn(async () => {}),
}));

const load = () => import('../background/timer-manager');

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  m.tabsGet.mockReset();
  m.tabsRemove.mockReset();
  m.buryTab.mockReset();
  m.notificationCreate.mockReset();
  m.tabsRemove.mockResolvedValue(undefined);
  m.notificationCreate.mockResolvedValue('notif');
});

describe('stash current tab', () => {
  it('buries the tab, closes it and offers undo', async () => {
    const { stashTab } = await load();
    m.tabsGet.mockResolvedValue({ id: 5, url: 'https://example.com/a', title: 'A', favIconUrl: '' });
    m.buryTab.mockResolvedValue({ id: 'e1' });

    const res = await stashTab(5);

    expect(res).toEqual({ ok: true });
    expect(m.buryTab).toHaveBeenCalledTimes(1);
    expect(m.tabsRemove).toHaveBeenCalledWith(5);
    expect(m.notificationCreate).toHaveBeenCalledTimes(1);
  });

  it('refuses a non-http tab', async () => {
    const { stashTab } = await load();
    m.tabsGet.mockResolvedValue({ id: 5, url: 'chrome://settings', title: 'Settings' });

    expect(await stashTab(5)).toEqual({ ok: false, error: 'unsupported' });
    expect(m.buryTab).not.toHaveBeenCalled();
    expect(m.tabsRemove).not.toHaveBeenCalled();
  });

  it('refuses a URL already in the graveyard', async () => {
    const { stashTab } = await load();
    m.tabsGet.mockResolvedValue({ id: 5, url: 'https://example.com/a', title: 'A' });
    store.graveyard = [{ id: 'old', url: 'https://example.com/a', title: 'A', faviconUrl: '', closedAt: 1, domain: 'example.com' }];

    expect(await stashTab(5)).toEqual({ ok: false, error: 'duplicate' });
    expect(m.buryTab).not.toHaveBeenCalled();
  });

  it('reports a vanished tab', async () => {
    const { stashTab } = await load();
    m.tabsGet.mockResolvedValue(null);

    expect(await stashTab(5)).toEqual({ ok: false, error: 'no-tab' });
    expect(m.buryTab).not.toHaveBeenCalled();
  });
});
