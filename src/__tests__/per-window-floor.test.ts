/**
 * minTabCount floor: global by default, per window when countTabsPerWindow is on.
 *
 * Two windows of two tabs and a floor of three: the global count is four, so
 * the floor never fires and each window can be aged down to one tab. Per-window
 * keeps each window above the floor independently.
 */
import { describe, it, expect } from 'vitest';
import { buildImmunityContext, isImmune } from '../background/immunity';
import { DEFAULT_SETTINGS } from '../shared/constants';
import type { Settings } from '../shared/types';

const settings = (over: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...over });

const tab = (id: number, windowId: number) =>
  ({ id, windowId, active: false, pinned: false, audible: false, url: `https://example.com/${id}` }) as any;

describe('minTabCount floor grouping', () => {
  it('counts per window when the setting is on', () => {
    const tabs = [tab(1, 10), tab(2, 10), tab(3, 20), tab(4, 20)];
    const ctx = buildImmunityContext(settings({ minTabCount: 3, countTabsPerWindow: true }), tabs);

    expect(isImmune(tab(1, 10), ctx)).toBe(true);
    expect(isImmune(tab(3, 20), ctx)).toBe(true);
  });

  it('counts globally when the setting is off', () => {
    const tabs = [tab(1, 10), tab(2, 10), tab(3, 20), tab(4, 20)];
    const ctx = buildImmunityContext(settings({ minTabCount: 3, countTabsPerWindow: false }), tabs);

    expect(isImmune(tab(1, 10), ctx)).toBe(false);
  });

  it('lets a crowded window age while a sparse one stays protected', () => {
    const tabs = [tab(1, 10), tab(2, 10), tab(3, 10), tab(4, 10), tab(5, 20)];
    const ctx = buildImmunityContext(settings({ minTabCount: 3, countTabsPerWindow: true }), tabs);

    expect(isImmune(tab(1, 10), ctx)).toBe(false);
    expect(isImmune(tab(5, 20), ctx)).toBe(true);
  });

  it('falls back to the global count for a tab without a window id', () => {
    const tabs = [tab(1, undefined as unknown as number), tab(2, 10), tab(3, 10), tab(4, 10)];
    const ctx = buildImmunityContext(settings({ minTabCount: 3, countTabsPerWindow: true }), tabs);

    // Four tabs overall, so the windowless tab is above the floor.
    expect(isImmune(tab(1, undefined as unknown as number), ctx)).toBe(false);
  });
});
