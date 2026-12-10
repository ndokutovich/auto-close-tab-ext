/**
 * Pure functions extracted for testability.
 * No browser API dependencies — these work in Node.js / vitest.
 */

import type { AgingStage, Settings, GraveyardEntry } from './types';
import { MAX_STAGE, BLINK_CLOSING_TEXT, MAX_TIMEOUT_MINUTES } from './constants';

/**
 * Compute the aging stage (0-4) based on elapsed time and total timeout.
 */
export function computeAgingStage(
  elapsedMs: number,
  timeoutMs: number,
  thresholdsMs?: number[] | null,
): AgingStage {
  if (timeoutMs <= 0) return 0;
  if (elapsedMs <= 0) return 0;
  if (elapsedMs >= timeoutMs) return MAX_STAGE;

  // Explicit marks: the stage is however many of them have been passed. Marks
  // beyond the timeout are simply never reached before the tab closes.
  if (thresholdsMs && thresholdsMs.length === MAX_STAGE) {
    let stage = 0;
    for (const mark of thresholdsMs) {
      if (elapsedMs >= mark) stage++;
    }
    return Math.min(MAX_STAGE, stage) as AgingStage;
  }

  const ratio = elapsedMs / timeoutMs;
  return Math.min(MAX_STAGE, Math.floor(ratio * (MAX_STAGE + 1))) as AgingStage;
}

/**
 * Validate user-supplied stage marks (in minutes).
 *
 * Returns the accepted list, or null to mean "use even fractions". Anything
 * ambiguous is rejected outright rather than repaired: a silently corrected
 * threshold list would age tabs on a schedule the user never chose.
 */
export function normalizeStageThresholds(
  input: unknown,
  timeoutMinutes?: number,
): number[] | null {
  if (!Array.isArray(input) || input.length !== MAX_STAGE) return null;

  // A mark at or past the timeout is unreachable — the tab closes at the
  // timeout before that stage could begin. Reject rather than accept a
  // schedule with stages that never show.
  // A mark must be strictly below the timeout to be reachable — a mark equal to
  // the timeout (including at the maximum timeout) fires only as the tab closes,
  // so the stage is never actually shown. When no timeout is given, bound by the
  // absolute maximum instead.
  const ceiling = typeof timeoutMinutes === 'number' && timeoutMinutes > 0
    ? Math.min(MAX_TIMEOUT_MINUTES, timeoutMinutes)
    : MAX_TIMEOUT_MINUTES + 1;

  let previous = 0;
  for (const value of input) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    if (value <= 0) return null;
    if (value >= ceiling) return null;
    if (value <= previous) return null; // must strictly ascend
    previous = value;
  }
  return [...input];
}

/**
 * Check if a tab should be closed (elapsed >= timeout).
 */
export function shouldClose(elapsedMs: number, timeoutMs: number): boolean {
  return elapsedMs >= timeoutMs;
}

/**
 * Check if a domain matches any entry in the whitelist.
 * Supports exact match and subdomain match (e.g., "github.com" matches "api.github.com").
 */
export function isDomainWhitelisted(hostname: string, whitelist: string[]): boolean {
  return whitelist.some(d => hostname === d || hostname.endsWith('.' + d));
}

/**
 * Extract hostname from a URL string. Returns empty string on failure.
 */
export function extractDomain(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/**
 * Check if a URL is a restricted browser-internal URL.
 */
export function isRestrictedUrl(url: string | undefined): boolean {
  if (!url) return false;
  const restricted = ['chrome://', 'about:', 'chrome-extension://', 'moz-extension://', 'safari-web-extension://'];
  return restricted.some(prefix => url.startsWith(prefix));
}

/**
 * Pure immunity check — given tab properties, determine if it should be immune.
 * This is the logic from immunity.ts without browser API calls.
 */
export interface TabProps {
  id: number;
  pinned: boolean;
  audible: boolean;
  url?: string;
}

export function isTabImmune(
  tab: TabProps,
  activeTabId: number | undefined,
  totalTabCount: number,
  settings: Pick<Settings, 'minTabCount' | 'whitelistedDomains'>
): boolean {
  if (tab.id === activeTabId) return true;
  if (tab.pinned) return true;
  if (tab.audible) return true;
  if (totalTabCount <= settings.minTabCount) return true;

  if (tab.url && settings.whitelistedDomains.length > 0) {
    const hostname = extractDomain(tab.url);
    if (hostname && isDomainWhitelisted(hostname, settings.whitelistedDomains)) {
      return true;
    }
  }

  if (isRestrictedUrl(tab.url)) return true;

  return false;
}

/**
 * Strip any known aging prefix from a title.
 */
const KNOWN_PREFIXES = ['\u23f3 ', '\ud83d\udca4 ', '\ud83d\udc7b ', '\u26a0\ufe0f '];

export function stripAgingPrefix(title: string): string {
  for (const prefix of KNOWN_PREFIXES) {
    if (title.startsWith(prefix)) {
      return title.slice(prefix.length);
    }
  }
  return title;
}

/**
 * Format a timestamp as relative time (e.g., "5m ago", "2h ago").
 */
export function formatTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * Build a default favicon URL from a page URL.
 */
export function defaultFavicon(url: string): string {
  try {
    return new URL(url).origin + '/favicon.ico';
  } catch {
    return '';
  }
}

/**
 * Sort graveyard entries by mode.
 */
export type GraveyardSortMode = 'recent' | 'domain' | 'alpha';

export function sortGraveyard(entries: GraveyardEntry[], mode: GraveyardSortMode): GraveyardEntry[] {
  const sorted = [...entries];
  switch (mode) {
    case 'recent':
      return sorted.sort((a, b) => b.closedAt - a.closedAt);
    case 'domain':
      return sorted.sort((a, b) => a.domain.localeCompare(b.domain) || b.closedAt - a.closedAt);
    case 'alpha':
      return sorted.sort((a, b) => a.title.localeCompare(b.title));
    default:
      return sorted;
  }
}

/**
 * Cap graveyard entries to maxSize, evicting oldest.
 */
export function capGraveyard<T>(entries: T[], maxSize: number): T[] {
  if (maxSize <= 0) return entries; // 0 = unlimited
  if (entries.length <= maxSize) return entries;
  return entries.slice(0, maxSize);
}

/**
 * Remove graveyard entries older than `maxAgeDays` days.
 * Returns a new array (does not mutate). `maxAgeDays <= 0` disables expiry.
 */
export function expireGraveyardEntries(
  entries: GraveyardEntry[],
  maxAgeDays: number,
  now: number
): GraveyardEntry[] {
  if (maxAgeDays <= 0) return entries;
  const cutoff = now - maxAgeDays * 86_400_000;
  return entries.filter(e => e.closedAt >= cutoff);
}

/**
 * Shift tab last-accessed timestamps forward by a pause/idle duration.
 * Tabs activated DURING the pause (lastAccessed > pausedSince) would end up
 * with `old + shift > now` — we clamp to `now` so their elapsed stays >= 0
 * (effectively "just accessed" when pause ends).
 *
 * Formula: new = min(old + shiftMs, now)
 *
 * Mutates the input in-place and returns it.
 */
export function shiftTabTimes(
  tabTimes: Record<number, number>,
  shiftMs: number,
  now: number
): Record<number, number> {
  if (shiftMs <= 0) return tabTimes;
  for (const idStr of Object.keys(tabTimes)) {
    const id = Number(idStr);
    const shifted = tabTimes[id] + shiftMs;
    tabTimes[id] = shifted > now ? now : shifted;
  }
  return tabTimes;
}

/**
 * Parse a numeric settings field. An empty or non-numeric field falls back
 * instead of becoming 0: `Number('')` is 0, and 0 is meaningful for the tab
 * floor and the graveyard cap, so a cleared field would silently switch them off.
 */
export function parseIntInput(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (trimmed === '') return fallback;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : fallback;
}
