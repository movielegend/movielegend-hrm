/**
 * Tính và định dạng tổng thời gian làm thêm giờ (OT) từ khung giờ bắt đầu/kết thúc hoặc validOtMinutes.
 */
export function computeOtDurationText(
  startVal?: string | Date | null,
  endVal?: string | Date | null,
  validOtMinutes?: number | string | null,
): string | null {
  let totalMinutes = Number(validOtMinutes) > 0 ? Math.round(Number(validOtMinutes)) : 0;

  if (!totalMinutes && startVal && endVal) {
    const parseMinutes = (val: string | Date): number | null => {
      if (typeof val === 'string') {
        const hhmm = val.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
        if (hhmm) {
          return Number(hhmm[1]) * 60 + Number(hhmm[2]);
        }
      }
      const d = new Date(val);
      if (!isNaN(d.getTime())) {
        return d.getHours() * 60 + d.getMinutes();
      }
      return null;
    };

    const startDate = new Date(startVal);
    const endDate = new Date(endVal);
    if (!isNaN(startDate.getTime()) && !isNaN(endDate.getTime())) {
      const diffMins = Math.round((endDate.getTime() - startDate.getTime()) / 60000);
      if (diffMins > 0) {
        totalMinutes = diffMins;
      }
    }

    if (!totalMinutes) {
      const sMins = parseMinutes(startVal);
      const eMins = parseMinutes(endVal);
      if (sMins !== null && eMins !== null) {
        totalMinutes = eMins >= sMins ? eMins - sMins : eMins + 24 * 60 - sMins;
      }
    }
  }

  if (totalMinutes <= 0) return null;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const decimalHours = Number((totalMinutes / 60).toFixed(2));

  if (hours > 0 && mins > 0) {
    return `${hours} giờ ${mins} phút (${decimalHours}h)`;
  }
  if (hours > 0) {
    return `${hours} giờ`;
  }
  return `${mins} phút`;
}
