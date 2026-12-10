import type browser from 'webextension-polyfill';
import type { Settings } from '../shared/types';
import { extractDomain, isDomainWhitelisted, isRestrictedUrl } from '../shared/pure';

export interface ImmunityContext {
  settings: Settings;
  activeTabId: number | undefined;
  totalTabCount: number;
  /** Tabs per window id. Only consulted when countTabsPerWindow is on. */
  tabCountByWindow?: Map<number, number>;
  lockedTabIds: Set<number>;
  visitedTabIds: Set<number>;
}

const EMPTY_TAB_URLS = ['about:blank', 'about:newtab', 'chrome://newtab/'];

export function buildImmunityContext(
  settings: Settings,
  tabs: browser.Tabs.Tab[],
  lockedTabIds: number[] = [],
  visitedTabIds: number[] = []
): ImmunityContext {
  const activeTab = tabs.find(t => t.active);
  const tabCountByWindow = new Map<number, number>();
  for (const tab of tabs) {
    if (tab.windowId === undefined) continue;
    tabCountByWindow.set(tab.windowId, (tabCountByWindow.get(tab.windowId) ?? 0) + 1);
  }
  return {
    settings,
    activeTabId: activeTab?.id,
    totalTabCount: tabs.length,
    tabCountByWindow,
    lockedTabIds: new Set(lockedTabIds),
    visitedTabIds: new Set(visitedTabIds),
  };
}

/**
 * Which count the floor compares this tab against: its own window when the
 * setting is on and the tab knows its window, otherwise every window together.
 */
function floorCountFor(tab: browser.Tabs.Tab, ctx: ImmunityContext): number {
  if (!ctx.settings.countTabsPerWindow || tab.windowId === undefined) {
    return ctx.totalTabCount;
  }
  return ctx.tabCountByWindow?.get(tab.windowId) ?? ctx.totalTabCount;
}

export function isImmune(
  tab: browser.Tabs.Tab,
  ctx: ImmunityContext
): boolean {
  if (tab.id === ctx.activeTabId) return true;
  if (tab.pinned) return true;
  if (tab.audible) return true;
  if (tab.id !== undefined && ctx.lockedTabIds.has(tab.id)) return true;

  // Protect a tab that has never been focused this session (opt-in): its aging
  // clock should start when you first look at it, not when it was opened.
  if (ctx.settings.protectUnvisited && tab.id !== undefined && !ctx.visitedTabIds.has(tab.id)) {
    return true;
  }

  if (floorCountFor(tab, ctx) <= ctx.settings.minTabCount) return true;

  // Tab groups protection (FF 138+ / Chrome)
  if (ctx.settings.protectGroupedTabs && (tab as any).groupId !== undefined && (tab as any).groupId !== -1) {
    return true;
  }

  if (tab.url && ctx.settings.whitelistedDomains.length > 0) {
    const hostname = extractDomain(tab.url);
    if (hostname && isDomainWhitelisted(hostname, ctx.settings.whitelistedDomains)) {
      return true;
    }
  }

  if (tab.url && EMPTY_TAB_URLS.includes(tab.url)) {
    return !ctx.settings.closeEmptyTabs;
  }

  if (isRestrictedUrl(tab.url)) return true;

  return false;
}
