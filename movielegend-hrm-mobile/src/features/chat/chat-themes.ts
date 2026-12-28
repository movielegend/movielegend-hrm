export interface ChatThemePreset {
  key: string;
  label: string;
  gradientColors: [string, string, ...string[]];
  previewColor: string;
  myBubbleColor: string;
  myBubbleTextColor: string;
  accentColor: string;
  isDark?: boolean;
}

export const CHAT_THEME_PRESETS: ChatThemePreset[] = [
  {
    key: 'default',
    label: 'Mặc định',
    gradientColors: ['#FFFFFF', '#FFFFFF'],
    previewColor: '#0084FF',
    myBubbleColor: '#0084FF',
    myBubbleTextColor: '#FFFFFF',
    accentColor: '#0084FF',
  },
  {
    key: 'messenger_blue',
    label: 'Xanh dương',
    gradientColors: ['#EFF6FF', '#DBEAFE', '#E0F2FE'],
    previewColor: '#0084FF',
    myBubbleColor: '#0084FF',
    myBubbleTextColor: '#FFFFFF',
    accentColor: '#0084FF',
  },
  {
    key: 'sunset',
    label: 'Hoàng hôn',
    gradientColors: ['#FFF7ED', '#FFEDD5', '#FCE7F3'],
    previewColor: '#F97316',
    myBubbleColor: '#EA580C',
    myBubbleTextColor: '#FFFFFF',
    accentColor: '#EA580C',
  },
  {
    key: 'lavender',
    label: 'Tím dịu',
    gradientColors: ['#FAF5FF', '#F3E8FF', '#EDE9FE'],
    previewColor: '#8B5CF6',
    myBubbleColor: '#7C3AED',
    myBubbleTextColor: '#FFFFFF',
    accentColor: '#7C3AED',
  },
  {
    key: 'emerald',
    label: 'Rừng xanh',
    gradientColors: ['#ECFDF5', '#D1FAE5', '#CCFBF1'],
    previewColor: '#10B981',
    myBubbleColor: '#059669',
    myBubbleTextColor: '#FFFFFF',
    accentColor: '#059669',
  },
  {
    key: 'rose',
    label: 'Hoa hồng',
    gradientColors: ['#FFF1F2', '#FFE4E6', '#FCE7F3'],
    previewColor: '#F43F5E',
    myBubbleColor: '#E11D48',
    myBubbleTextColor: '#FFFFFF',
    accentColor: '#E11D48',
  },
  {
    key: 'midnight',
    label: 'Đêm tối',
    gradientColors: ['#0F172A', '#1E293B', '#0B1120'],
    previewColor: '#1E293B',
    myBubbleColor: '#3B82F6',
    myBubbleTextColor: '#FFFFFF',
    accentColor: '#3B82F6',
    isDark: true,
  },
  {
    key: 'ocean_dark',
    label: 'Đại dương',
    gradientColors: ['#0C4A6E', '#102739', '#082F49'],
    previewColor: '#0369A1',
    myBubbleColor: '#0284C7',
    myBubbleTextColor: '#FFFFFF',
    accentColor: '#0284C7',
    isDark: true,
  },
];

export function getChatTheme(themeKey?: string | null): ChatThemePreset {
  return CHAT_THEME_PRESETS.find((t) => t.key === themeKey) ?? CHAT_THEME_PRESETS[0]!;
}
