import { useMemo } from 'react';

export type SeasonalThemeId = 'none' | 'noel';

export interface SeasonalThemeConfig {
  theme: SeasonalThemeId;
  enabled: boolean;
  startAt: string;
  endAt: string;
  snowfall: boolean;
  greeting: string;
  greetingStartAt: string;
  greetingEndAt: string;
  /** Set true while testing so popup shows before 25/12 03:00 on every reload. */
  previewGreetingForTest: boolean;
}

/**
 * Default client-side seasonal window (auto-expires after endAt without rebuilding).
 * Can later be overridden by backend SystemSetting (/system-settings/seasonal-theme).
 */
export const DEFAULT_SEASONAL_CONFIG: SeasonalThemeConfig = {
  theme: 'none',
  enabled: false,
  startAt: '2026-12-20T00:00:00+07:00',
  endAt: '2026-12-27T23:59:59+07:00',
  snowfall: false,
  greeting: 'Giáng sinh an lành',
  greetingStartAt: '2026-12-25T03:00:00+07:00',
  greetingEndAt: '2026-12-27T23:59:59+07:00',
  previewGreetingForTest: false,
};

export function isChristmasGreetingWindowActive(config: SeasonalThemeConfig = DEFAULT_SEASONAL_CONFIG): boolean {
  if (!config.enabled || config.theme !== 'noel') return false;
  if (config.previewGreetingForTest) return true;
  const now = Date.now();
  const startMs = Date.parse(config.greetingStartAt);
  const endMs = Date.parse(config.greetingEndAt);
  return !Number.isNaN(startMs) && !Number.isNaN(endMs) && now >= startMs && now <= endMs;
}

export function useSeasonalTheme() {
  return useMemo(() => {
    const config = DEFAULT_SEASONAL_CONFIG;
    const now = Date.now();
    const startMs = Date.parse(config.startAt);
    const endMs = Date.parse(config.endAt);

    const inWindow =
      !Number.isNaN(startMs) &&
      !Number.isNaN(endMs) &&
      now >= startMs &&
      now <= endMs;

    const isNoelActive =
      config.enabled && config.theme === 'noel' && inWindow;

    return {
      config,
      isNoelActive,
      showSnowfall: isNoelActive && config.snowfall,
      isGreetingPopupActive: isChristmasGreetingWindowActive(config),
    };
  }, []);
}
