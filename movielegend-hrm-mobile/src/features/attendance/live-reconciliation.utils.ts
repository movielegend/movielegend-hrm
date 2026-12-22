import type { TikTokMatchStatus } from '../../types/attendance.types';

export function isLiveDepartmentNameOrCode(name?: string | null, code?: string | null): boolean {
  const n = (name || '').toLowerCase();
  const c = (code || '').toLowerCase();
  return n.includes('live') || c.includes('live');
}

export function formatMinutesToDuration(minutes?: number | null): string {
  if (typeof minutes !== 'number' || Number.isNaN(minutes) || minutes < 0) return '--';
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}p`;
  return `${h}h ${String(m).padStart(2, '0')}p`;
}

export function formatLiveClockTime(value?: string | null): string {
  if (!value) return '--:--';
  if (/^\d{1,2}:\d{2}$/.test(value.trim())) return value.trim();
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export interface TikTokMatchBadgeConfig {
  label: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
}

export function getTikTokMatchBadge(status?: TikTokMatchStatus | string | null): TikTokMatchBadgeConfig {
  switch (status) {
    case 'MATCHED':
      return {
        label: 'Đã khớp TikTok',
        bgColor: '#DCFCE7',
        textColor: '#15803D',
        borderColor: '#BBF7D0',
      };
    case 'MANUAL':
      return {
        label: 'Gán thủ công',
        bgColor: '#E0F2FE',
        textColor: '#0369A1',
        borderColor: '#BAE6FD',
      };
    case 'CROSS_CHANNEL':
      return {
        label: 'Đứng chéo kênh',
        bgColor: '#FEF3C7',
        textColor: '#B45309',
        borderColor: '#FDE68A',
      };
    case 'UNMATCHED':
      return {
        label: 'Chưa tìm thấy phiên Live',
        bgColor: '#FEE2E2',
        textColor: '#B91C1C',
        borderColor: '#FECACA',
      };
    default:
      return {
        label: 'Chờ đối chiếu TikTok',
        bgColor: '#F1F5F9',
        textColor: '#475569',
        borderColor: '#E2E8F0',
      };
  }
}
