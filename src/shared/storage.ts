import browser from 'webextension-polyfill';
import type { Settings, GraveyardEntry, AgingStage } from './types';
import { DEFAULT_SETTINGS, STORAGE_KEYS, MIN_TIMEOUT_MINUTES, MAX_TIMEOUT_MINUTES } from './constants';
import { capGraveyard, normalizeStageThresholds } from './pure';

// --- Settings ---

export async function getSettings(): Promise<Settings> {
  try {
    const result = await browser.storage.local.get(STORAGE_KEYS.SETTINGS);
    return sanitizeSettings(result[STORAGE_KEYS.SETTINGS] as Partial<Settings> | undefined);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** NaN survives `??`, so finiteness is checked before the fallback. */
function toFiniteNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(toFiniteNumber(value, fallback))));
}

function sanitizeSettings(stored: Partial<Settings> | undefined, base: Settings = DEFAULT_SETTINGS): Settings {
  const merged: Partial<Settings> = { ...base, ...stored };
  const timeoutMinutes = Math.max(
    MIN_TIMEOUT_MINUTES,
    Math.min(MAX_TIMEOUT_MINUTES, toFiniteNumber(merged.timeoutMinutes, base.timeoutMinutes)),
  );

  return {
    ...merged,
    timeoutMinutes,
    minTabCount: clampInt(merged.minTabCount, base.minTabCount, 0, 100),
    graveyardMaxSize: clampInt(merged.graveyardMaxSize, base.graveyardMaxSize, 0, 10_000),
    graveyardRetentionDays: clampInt(merged.graveyardRetentionDays, base.graveyardRetentionDays, 0, 365),
    historySyncEnabled: !!merged.historySyncEnabled,
    faviconDimming: !!merged.faviconDimming,
    titlePrefix: !!merged.titlePrefix,
    titleBlink: !!merged.titleBlink,
    // Validated against the timeout being saved, so a stage that could never be
    // reached before closure is rejected rather than stored.
    stageThresholdMinutes: normalizeStageThresholds(merged.stageThresholdMinutes, timeoutMinutes),
    closeEmptyTabs: !!merged.closeEmptyTabs,
    protectGroupedTabs: !!merged.protectGroupedTabs,
    protectUnvisited: !!merged.protectUnvisited,
    reprotectRestoredTabs: !!merged.reprotectRestoredTabs,
    expireAction: merged.expireAction === 'discard' ? 'discard' : 'close',
    countTabsPerWindow: !!merged.countTabsPerWindow,
    whitelistedDomains: Array.isArray(merged.whitelistedDomains)
      ? merged.whitelistedDomains.filter((d): d is string => typeof d === 'string').slice(0, 100)
      : base.whitelistedDomains,
  };
}

export async function saveSettings(partial: Partial<Settings>): Promise<Settings> {
  const current = await getSettings();
  const updated = sanitizeSettings(partial, current);

  await browser.storage.local.set({ [STORAGE_KEYS.SETTINGS]: updated });
  return updated;
}

// --- Tab times ---

export async function getTabTimes(): Promise<Record<number, number>> {
  try {
    const result = await browser.storage.local.get(STORAGE_KEYS.TAB_TIMES);
    return (result[STORAGE_KEYS.TAB_TIMES] as Record<number, number> | undefined) ?? {};
  } catch {
    return {};
  }
}

export async function setTabTimes(times: Record<number, number>): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.TAB_TIMES]: times });
}

// --- Tab stages ---

export async function getTabStages(): Promise<Record<number, AgingStage>> {
  try {
    const result = await browser.storage.local.get(STORAGE_KEYS.TAB_STAGES);
    return (result[STORAGE_KEYS.TAB_STAGES] as Record<number, AgingStage> | undefined) ?? {};
  } catch {
    return {};
  }
}

export async function setTabStages(stages: Record<number, AgingStage>): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.TAB_STAGES]: stages });
}

// --- Graveyard ---

export async function getGraveyard(): Promise<GraveyardEntry[]> {
  try {
    const result = await browser.storage.local.get(STORAGE_KEYS.GRAVEYARD);
    const data = result[STORAGE_KEYS.GRAVEYARD];
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function addToGraveyard(entry: GraveyardEntry, maxSize: number): Promise<GraveyardEntry[]> {
  const graveyard = await getGraveyard();
  graveyard.unshift(entry);
  const capped = capGraveyard(graveyard, maxSize);
  await browser.storage.local.set({ [STORAGE_KEYS.GRAVEYARD]: capped });
  return capped;
}

export async function removeFromGraveyard(id: string): Promise<GraveyardEntry[]> {
  let graveyard = await getGraveyard();
  graveyard = graveyard.filter(e => e.id !== id);
  await browser.storage.local.set({ [STORAGE_KEYS.GRAVEYARD]: graveyard });
  return graveyard;
}

export async function setGraveyard(entries: GraveyardEntry[]): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.GRAVEYARD]: entries });
}

export async function clearGraveyard(): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.GRAVEYARD]: [] });
}

// --- Pause state ---

export async function getPausedSince(): Promise<number | null> {
  try {
    const result = await browser.storage.local.get(STORAGE_KEYS.PAUSED_SINCE);
    const value = result[STORAGE_KEYS.PAUSED_SINCE];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export async function setPausedSince(value: number | null): Promise<void> {
  if (value === null) {
    await browser.storage.local.remove(STORAGE_KEYS.PAUSED_SINCE);
  } else {
    await browser.storage.local.set({ [STORAGE_KEYS.PAUSED_SINCE]: value });
  }
}

// --- Locked tabs ---

export async function getLockedTabs(): Promise<number[]> {
  try {
    const result = await browser.storage.local.get(STORAGE_KEYS.LOCKED_TABS);
    const data = result[STORAGE_KEYS.LOCKED_TABS];
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function setLockedTabs(tabIds: number[]): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.LOCKED_TABS]: tabIds });
}

// --- Visited tabs (tabs that have been focused at least once this session) ---

export async function getVisitedTabs(): Promise<number[]> {
  try {
    const result = await browser.storage.local.get(STORAGE_KEYS.VISITED_TABS);
    const data = result[STORAGE_KEYS.VISITED_TABS];
    return Array.isArray(data) ? data.filter((id): id is number => typeof id === 'number') : [];
  } catch {
    return [];
  }
}

export async function setVisitedTabs(tabIds: number[]): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.VISITED_TABS]: tabIds });
}

export async function lockTab(tabId: number): Promise<number[]> {
  const locked = await getLockedTabs();
  if (!locked.includes(tabId)) {
    locked.push(tabId);
    await setLockedTabs(locked);
  }
  return locked;
}

export async function unlockTab(tabId: number): Promise<number[]> {
  let locked = await getLockedTabs();
  locked = locked.filter(id => id !== tabId);
  await setLockedTabs(locked);
  return locked;
}

export async function isTabLocked(tabId: number): Promise<boolean> {
  const locked = await getLockedTabs();
  return locked.includes(tabId);
}

// --- Full export/import ---

export async function exportAllData(): Promise<string> {
  const data = await browser.storage.local.get(null);
  return JSON.stringify(data, null, 2);
}

export async function importData(jsonString: string): Promise<void> {
  const data = JSON.parse(jsonString);
  if (typeof data !== 'object' || data === null) throw new Error('Invalid data');

  const toImport: Record<string, unknown> = {};

  // Settings — run through saveSettings validation
  if (data[STORAGE_KEYS.SETTINGS] && typeof data[STORAGE_KEYS.SETTINGS] === 'object') {
    await saveSettings(data[STORAGE_KEYS.SETTINGS]);
  }

  // Graveyard — validate each entry
  if (Array.isArray(data[STORAGE_KEYS.GRAVEYARD])) {
    const valid = data[STORAGE_KEYS.GRAVEYARD].filter((e: unknown) =>
      typeof e === 'object' && e !== null &&
      typeof (e as any).url === 'string' && (e as any).url.length > 0 &&
      typeof (e as any).title === 'string' &&
      // 1e400 in a JSON file parses to Infinity, which typeof reports as 'number'
      typeof (e as any).closedAt === 'number' && Number.isFinite((e as any).closedAt)
    ).map((e: any) => ({
      id: typeof e.id === 'string' && e.id.length > 0 && e.id.length <= 128
        ? e.id
        : `imported-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      url: e.url,
      title: e.title,
      faviconUrl: typeof e.faviconUrl === 'string' ? e.faviconUrl : '',
      closedAt: e.closedAt,
      domain: typeof e.domain === 'string' ? e.domain : '',
    }));
    toImport[STORAGE_KEYS.GRAVEYARD] = valid;
  }

  // Locked tabs — validate as number array
  if (Array.isArray(data[STORAGE_KEYS.LOCKED_TABS])) {
    toImport[STORAGE_KEYS.LOCKED_TABS] = data[STORAGE_KEYS.LOCKED_TABS].filter(
      (id: unknown) => typeof id === 'number' && Number.isFinite(id)
    );
  }

  if (Object.keys(toImport).length > 0) {
    await browser.storage.local.set(toImport);
  }
}
