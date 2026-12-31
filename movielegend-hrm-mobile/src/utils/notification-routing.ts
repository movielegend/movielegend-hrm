import type { AuthUser } from '../types/user.types';
import type { NotificationTargetDto } from '../types/notification.types';
import { colors } from '../theme/colors';

export function stringMeta(metadata: Record<string, unknown> | null | undefined, key: string): string | null {
  const value = metadata?.[key];
  return typeof value === 'string' ? value : null;
}

export function roleBase(user: AuthUser | null): '/admin' | '/hr' | '/accountant' | '/leader' | '/employee' | '/warehouse-manager' {
  if (user?.roles.includes('ADMIN')) return '/admin';
  if (
    (user?.roles.includes('ACCOUNTANT') ||
    user?.roles.some((r: any) => String(typeof r === 'string' ? r : r?.code || '').startsWith('ACCOUNTANT')) ||
    user?.position?.name?.toLowerCase().includes('kế toán') ||
    user?.department?.name?.toLowerCase().includes('kế toán')) &&
    !user?.roles.includes('HR') &&
    !user?.roles.includes('ADMIN')
  ) {
    return '/accountant';
  }
  if (user?.roles.includes('HR')) return '/hr';
  if (user?.roles.includes('WAREHOUSE_MANAGER')) return '/warehouse-manager';
  if (user?.roles.includes('LEADER')) return '/leader';
  return '/employee';
}

export function notificationRoute(target: NotificationTargetDto, user: AuthUser | null): string | null {
  const notification = target.notification;
  const taskId = notification.taskId ?? stringMeta(notification.metadata, 'taskId');
  const requestId = stringMeta(notification.metadata, 'requestId');
  const assetId = stringMeta(notification.metadata, 'assetId');
  const issueId = stringMeta(notification.metadata, 'issueId');
  const approvalRequestId = stringMeta(notification.metadata, 'approvalRequestId');
  const contractId = stringMeta(notification.metadata, 'contractId');
  const transferId = stringMeta(notification.metadata, 'transferId');
  const incidentId = stringMeta(notification.metadata, 'incidentId');
  const groupId = stringMeta(notification.metadata, 'groupId');
  const violationId = stringMeta(notification.metadata, 'violationId');
  const postId = stringMeta(notification.metadata, 'postId');
  const swapId = stringMeta(notification.metadata, 'swapId');
  const feedbackId = stringMeta(notification.metadata, 'feedbackId');
  const leaveRequestId = stringMeta(notification.metadata, 'leaveRequestId');
  const overtimeRequestId = stringMeta(notification.metadata, 'overtimeRequestId');
  const metaRoute = stringMeta(notification.metadata, 'route');
  const otReportId = stringMeta(notification.metadata, 'otReportId') || (metaRoute?.includes('ot-report') ? 'true' : null);
  
  const base = roleBase(user);

  const notifTitle = (notification.title || '').toLowerCase();
  const notifBody = (notification.body || '').toLowerCase();
  const notifFullText = `${notifTitle} ${notifBody}`;

  // 0. CROSS DEPARTMENT REQUESTS (Ưu tiên kiểm tra trước các text chung như 'nộp báo cáo')
  const crossReqId = requestId || stringMeta(notification.metadata, 'id') || stringMeta(notification.metadata, 'crossDepartmentRequestId');
  if (
    notification.type === 'CROSS_DEPARTMENT_REQUESTED' || 
    notification.type.startsWith('CROSS_DEPARTMENT_') ||
    notifTitle.includes('luân chuyển') ||
    notifTitle.includes('phối hợp liên phòng ban')
  ) {
    if (crossReqId) return `${base}/cross-department/${crossReqId}`;
    return `${base}/cross-department`;
  }

  // OT REPORTS (Báo cáo OT Ca Live)
  if (
    otReportId ||
    (notification.type as string) === 'OT_REPORT_SUBMITTED' ||
    (notification.type as string)?.startsWith('OT_REPORT_') ||
    notifTitle.includes('báo cáo ot') ||
    notifTitle.includes('ot live') ||
    notifTitle.includes('ca live') ||
    notifFullText.includes('báo cáo ot live') ||
    notifFullText.includes('ot live') ||
    notifFullText.includes('ca live')
  ) {
    if (base === '/leader' || base === '/admin' || base === '/hr') {
      return '/leader/ot-report-approvals';
    }
    return '/employee/ot-report';
  }

    // 1. DAILY REPORTS (Báo cáo cuối ngày)
  const reportId = stringMeta(notification.metadata, 'reportId');
  const notifCategory = stringMeta(notification.metadata, 'category');
  const notifMetaType = stringMeta(notification.metadata, 'type');

  if (
    reportId ||
    notifCategory === 'DAILY_REPORT' ||
    notifMetaType?.startsWith('DAILY_REPORT') ||
    notifTitle.includes('báo cáo cuối ngày') ||
    notifTitle.includes('báo cáo ngày') ||
    notifFullText.includes('nộp báo cáo cuối ngày') ||
    (notifFullText.includes('đánh giá') && notifFullText.includes('báo cáo cuối ngày')) ||
    (notifFullText.includes('nộp báo cáo') && !notifFullText.includes('luân chuyển') && !notifFullText.includes('phối hợp'))
  ) {
    if (base === '/admin' || base === '/hr') {
      return '/admin/daily-reports';
    }
    if (base === '/leader') {
      return '/leader/daily-report';
    }
    return '/employee/daily-report';
  }
  
  if (notification.type === 'ACCOUNT_APPROVAL_REQUESTED' && approvalRequestId) return `${base}/approvals/${approvalRequestId}`;
  if (metaRoute && (base === '/leader' || base === '/hr' || base === '/admin' || base === '/accountant')) {
    if (metaRoute.startsWith('/')) return metaRoute;
  }
  if (leaveRequestId) {
    if (base === '/leader') return `/leader/leave-approvals`;
    if (base === '/hr' || base === '/admin') return `${base}/requests`;
    return `/employee/requests`;
  }
  if (overtimeRequestId) {
    if (base === '/leader') return `/leader/overtime-approvals`;
    if (base === '/hr' || base === '/admin') return `${base}/requests`;
    return `/employee/requests`;
  }
  if (requestId) {
    if (base === '/admin') return `/admin/employee-requests/${requestId}`;
    if (base === '/hr') return `/hr/employee-requests/${requestId}`;
    if (base === '/accountant') return `/accountant/employee-requests/${requestId}`;
    if (base === '/leader') return `/leader/employee-requests/${requestId}`;
    if (base === '/employee') return `/employee/requests/${requestId}`;
  }
  if (swapId) {
    if (base === '/leader') return `/leader/shift-swaps`;
    return `/employee/shift-swaps`;
  }
  if (feedbackId) {
    if (base === '/admin' || base === '/hr') return `/admin/feedbacks/${feedbackId}`;
    return `${base}/feedbacks/${feedbackId}`;
  }
  if (notification.type === 'SYSTEM' && (notification.title === 'Yêu cầu đổi ca làm việc' || notification.title === 'Kết quả đơn đổi ca' || notification.title === 'Yêu cầu duyệt đổi ca')) {
    if (base === '/leader') return `/leader/shift-swaps`;
    return `/employee/shift-swaps`;
  }
  if (notification.type.startsWith('TASK_') && taskId) return `${base}/tasks/${taskId}`;
  if (notification.type.startsWith('CROSS_DEPARTMENT_') && requestId) return `${base}/cross-department/${requestId}`;
  if (notification.type.startsWith('ASSET_INCIDENT_') && incidentId) return `${base}/asset-incidents/${incidentId}`;
  if (notification.type.startsWith('ASSET_') && assetId) return `${base}/assets/${assetId}`;
  if (notification.type.startsWith('MATERIAL_ISSUE_') && issueId) return `${base}/material-issues/${issueId}`;
  if (notification.type.startsWith('STOCK_TRANSFER_') && transferId) return `${base}/stock-transfers/${transferId}`;
  if (notification.type.startsWith('CHAT_') && groupId) {
    const chatBase = base === '/warehouse-manager' ? '/employee' : base;
    return `${chatBase}/chat/${groupId}`;
  }
  if (notification.type.startsWith('NEWSFEED_POST_') && postId) {
    if ((notification.type as string) === 'NEWSFEED_POST_PENDING') {
      const pendingBase = (base === '/admin' || base === '/hr') ? base : '/leader';
      return `${pendingBase}/newsfeed/pending/${postId}`;
    }
    const targetBase = base === '/warehouse-manager' ? '/employee' : base;
    return `${targetBase}/newsfeed/${postId}`;
  }
  if (notification.type === 'SYSTEM' && postId) {
    const targetBase = base === '/warehouse-manager' ? '/employee' : base;
    return `${targetBase}/newsfeed/${postId}`;
  }

  const t = (notification.title || '').toLowerCase();
  const b = (notification.body || '').toLowerCase();
  const text = `${t} ${b}`;

  const notifType = notification.type || '';
  const metaType = stringMeta(notification.metadata, 'type') || '';

  // 1. Documents & Department Files Routing (Priority over generic words)
  const documentId = stringMeta(notification.metadata, 'documentId');
  if (
    documentId ||
    stringMeta(notification.metadata, 'screen') === 'DocumentList' ||
    notification.type.startsWith('DOCUMENT_') ||
    t.includes('tài liệu') ||
    b.includes('tài liệu')
  ) {
    if (user?.roles.includes('ADMIN')) return '/admin/documents';
    if (user?.roles.includes('HR') || user?.roles.includes('ACCOUNTANT')) return '/hr/documents';
    if (user?.roles.includes('LEADER')) return '/leader/documents';
    return '/employee/documents';
  }

  // 2. Leveling & Level Projects Routing
  if (
    notifType.startsWith('LEVEL_') ||
    metaType.startsWith('LEVEL_') ||
    t.includes('dự án cấp bậc') ||
    t.includes('dự án level') ||
    t.includes('cấp bậc') ||
    t.includes('việc con') ||
    t.includes('thăng cấp') ||
    t.includes('lên cấp') ||
    t.includes('xét cấp bậc') ||
    b.includes('dự án cấp bậc') ||
    b.includes('dự án level') ||
    b.includes('việc con') ||
    b.includes('cấp bậc') ||
    b.includes('thăng cấp')
  ) {
    if (base === '/admin') return '/admin/levels';
    if (base === '/leader') return '/leader/level-projects';
    return '/employee/level-projects';
  }

  // 3. Bonus Vault & Points Routing
  if (
    notifType.startsWith('VAULT_') ||
    metaType.startsWith('VAULT_') ||
    text.includes('ví thưởng') ||
    text.includes('điểm thưởng') ||
    text.includes('thưởng cuối năm') ||
    text.includes('rút ví') ||
    text.includes('rút điểm') ||
    text.includes('thưởng tết') ||
    text.includes('lệnh chi tiền') ||
    text.includes('chi trả') ||
    text.includes('tất toán') ||
    text.includes('yêu cầu rút') ||
    text.includes('trao gói thưởng') ||
    text.includes('trao điểm thưởng')
  ) {
    if (base === '/admin') {
      return '/admin/tet-wallet?tab=WITHDRAWALS';
    }
    if (base === '/leader') {
      const userDept = (user?.department?.name || '').toLowerCase();
      if (userDept.includes('kế toán') || userDept.includes('tài chính') || user?.roles?.includes('ACCOUNTANT')) {
        return '/leader/disbursement';
      }
      return '/leader/vault';
    }
    return `${base}/vault`;
  }

  if (
    notification.type === 'PAYSLIP_AVAILABLE' ||
    notification.type === 'PAYROLL_APPROVED' ||
    stringMeta(notification.metadata, 'screen') === 'EmployeePayslip' ||
    stringMeta(notification.metadata, 'type') === 'PAYSLIP_OFFICIAL_IMAGE' ||
    t.includes('phiếu lương')
  ) {
    return `${base}/payslip`;
  }

  if (
    stringMeta(notification.metadata, 'screen') === 'MonthlyTimesheet' ||
    stringMeta(notification.metadata, 'type') === 'TIMESHEET_OFFICIAL_IMAGE' ||
    t.includes('bảng chấm công') ||
    t.includes('bảng công')
  ) {
    return `${base}/timesheet`;
  }

  if (notification.type === 'SYSTEM' && (t.includes('phân ca mới') || t.includes('phân ca làm việc mới'))) {
    return `${base}/schedule`;
  }
  if (notification.type === 'SYSTEM' && (t.includes('check in') || t.includes('check out') || t.includes('chấm công') || t.includes('giờ làm việc') || t.includes('ca làm việc') || t.includes('ra ca') || t.includes('vào ca'))) {
    const isCheckout = t.includes('check out') || t.includes('ra ca') || t.includes('kết thúc ca');
    const safeBase = (base === '/accountant' || base === '/admin' || base === '/warehouse-manager') ? '/employee' : base;
    return isCheckout ? `${safeBase}/attendance/check-out` : `${safeBase}/attendance/check-in`;
  }
  if (notification.type === 'SYSTEM' && (t.includes('công việc') || t.includes('nhiệm vụ') || t.includes('task')) && taskId) {
    return `${base}/tasks/${taskId}`;
  }
  if (
    contractId ||
    notification.type.startsWith('CONTRACT_') ||
    t.includes('ký hợp đồng') ||
    t.includes('hợp đồng mới')
  ) {
    const contractBase = base === '/warehouse-manager' ? '/employee' : base;
    return contractId ? `${contractBase}/contracts/${contractId}` : `${contractBase}/contracts`;
  }
  
  return null;
}

export function getNotificationIcon(type: string, title?: string): any {
  const t = (title || '').toLowerCase();
  if (t.includes('ot') || t.includes('ca live') || type?.startsWith('OT_REPORT_')) return 'video-outline';
  if (t.includes('báo cáo') || type.startsWith('DAILY_REPORT_')) return 'clipboard-text-clock-outline';
  if (type.startsWith('DOCUMENT_') || type.startsWith('CONTRACT_') || t.includes('tài liệu')) return 'file-document-outline';
  if (t.includes('dự án cấp bậc') || t.includes('cấp bậc') || t.includes('việc con') || t.includes('thăng cấp') || type.startsWith('LEVEL_')) return 'trophy-award';
  if (t.includes('ví thưởng') || t.includes('điểm thưởng') || t.includes('rút tiền') || t.includes('rút ví') || t.includes('thưởng cuối năm') || type.startsWith('VAULT_')) return 'wallet-giftcard';
  if (type.startsWith('TASK_')) return 'clipboard-check-outline';
  if (type.startsWith('ASSET_INCIDENT_')) return 'alert-circle-outline';
  if (type.startsWith('ASSET_')) return 'desktop-mac';
  if (type.startsWith('MATERIAL_ISSUE_') || type.startsWith('STOCK_')) return 'package-variant-closed';
  if (type.startsWith('PAYROLL_') || type.startsWith('PAYSLIP_')) return 'cash-multiple';
  if (type.startsWith('CHAT_')) return 'chat-processing-outline';
  if (type.startsWith('VIOLATION_')) return 'gavel';
  if (type.startsWith('NEWSFEED_')) return 'newspaper-variant-outline';
  if (type === 'KPI_FINALIZED') return 'target';
  if (type === 'KPI_UPDATED') return 'target-account';
  if (type === 'SYSTEM' && (title === 'Phân ca mới' || title === 'Phân ca làm việc mới')) return 'calendar-clock';
  if (type === 'SYSTEM') return 'bell-outline';
  
  return 'bell-outline';
}

export function getNotificationColor(type: string, title?: string): string {
  const t = (title || '').toLowerCase();
  if (t.includes('báo cáo') || type.startsWith('DAILY_REPORT_')) return '#315DE5';
  if (type.startsWith('DOCUMENT_') || t.includes('tài liệu')) return colors.primary;
  if (t.includes('dự án cấp bậc') || t.includes('cấp bậc') || t.includes('thăng cấp') || type.startsWith('LEVEL_')) return '#0F766E';
  if (t.includes('ví thưởng') || t.includes('điểm thưởng') || t.includes('thưởng cuối năm') || type.startsWith('VAULT_')) return '#D97706';
  if (type.startsWith('TASK_')) return colors.primary;
  if (type.startsWith('ASSET_INCIDENT_')) return colors.danger;
  if (type.startsWith('ASSET_')) return colors.warning;
  if (type.startsWith('MATERIAL_')) return colors.info;
  if (type.startsWith('PAYROLL_')) return colors.success;
  if (type === 'ACCOUNT_APPROVAL_REQUESTED') return colors.warning;
  if (type === 'NEWSFEED_POST_PENDING') return colors.warning;
  if (type.includes('REJECTED') || type.includes('FAILED') || t.includes('từ chối') || t.includes('sửa lại')) return colors.danger;
  if (type.includes('APPROVED') || type.includes('CONFIRMED') || t.includes('thành công') || t.includes('đã duyệt')) return colors.success;
  if (type === 'SYSTEM' && (title === 'Phân ca mới' || title === 'Phân ca làm việc mới')) return colors.primary;
  
  return colors.muted;
}

