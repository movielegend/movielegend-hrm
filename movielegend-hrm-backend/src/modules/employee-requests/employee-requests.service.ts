import { Injectable } from '@nestjs/common';
import { AccountStatus, EmployeeRequestStatus, EmployeeRequestType, Prisma, NotificationType, RoleScopeType, ShiftAssignmentStatus } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import moment from 'moment-timezone';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { badRequest, forbidden, notFound } from '../../common/utils/error.util';
import { PrismaService } from '../../database/prisma.service';
import { DepartmentScopeService } from '../phase2-policy/department-scope.service';
import { BusinessTimeService } from '../time/business-time.service';
import {
  CreateEmployeeRequestDto,
  EmployeeRequestQueryDto,
  ApproveEmployeeRequestDto,
  RejectEmployeeRequestDto,
  ExportTransactionsQueryDto,
  ImportPaymentBatchDto,
  ImportPaymentItemDto,
  CreateExpenseFromPurchaseDto,
  ResubmitPurchaseByHrDto,
  FulfillPurchaseByHrDto,
  RequestCancelCompensatoryDto,
  DecideCancelCompensatoryDto,
  ConfirmReceiptDto,
} from './dto/employee-request.dto';
import { NotificationsService } from '../notifications/notifications.service';

function getRequestCreateTitle(type: EmployeeRequestType | string, title?: string): string {
  if (title?.includes('[LÀM BÙ]') || type === 'COMPENSATORY_WORK') return 'Đơn xin làm bù mới';
  if (title?.includes('[TẠM ỨNG CHI PHÍ]') || type === 'WORK_ADVANCE') return 'Đề nghị tạm ứng chi phí mới';
  if (title?.includes('[ACCOUNT_DELETION]')) return 'Yêu cầu xóa tài khoản mới';
  switch (type) {
    case EmployeeRequestType.PURCHASE:
      return 'Đề xuất mua sắm mới';
    case EmployeeRequestType.ADVANCE:
      return 'Đơn xin tạm ứng mới';
    case EmployeeRequestType.EXPENSE:
      return 'Đơn yêu cầu thanh toán mới';
    case EmployeeRequestType.LATE_ARRIVAL:
      return 'Đơn xin đi muộn mới';
    case EmployeeRequestType.EARLY_LEAVE:
      return 'Đơn xin về sớm mới';
    case EmployeeRequestType.LEAVE:
      return 'Đơn xin nghỉ phép mới';
    case EmployeeRequestType.OVERTIME:
      return 'Đơn làm thêm giờ mới';
    case EmployeeRequestType.ATTENDANCE_ADJUSTMENT:
      return 'Đơn giải trình/bổ sung công mới';
    case EmployeeRequestType.SHIFT_REGISTRATION:
      return 'Đăng ký ca làm việc mới';
    case EmployeeRequestType.SHIFT_SWAP:
      return 'Đơn xin đổi ca mới';
    case EmployeeRequestType.BUSINESS_TRIP:
      return 'Đơn xin đi công tác mới';
    case EmployeeRequestType.EQUIPMENT:
      return 'Yêu cầu cấp thiết bị mới';
    default:
      return 'Yêu cầu nhân viên mới';
  }
}

function getRequestApproveTitle(type: EmployeeRequestType | string, title?: string): string {
  if (title?.includes('[LÀM BÙ]') || type === 'COMPENSATORY_WORK') return 'Đơn làm bù đã được duyệt';
  if (title?.includes('[TẠM ỨNG CHI PHÍ]') || type === 'WORK_ADVANCE') return 'Đề nghị tạm ứng chi phí đã được duyệt';
  if (title?.includes('[ACCOUNT_DELETION]')) return 'Yêu cầu xóa tài khoản đã được duyệt';
  switch (type) {
    case EmployeeRequestType.LATE_ARRIVAL:
      return 'Đơn xin đi muộn đã được duyệt';
    case EmployeeRequestType.EARLY_LEAVE:
      return 'Đơn xin về sớm đã được duyệt';
    case EmployeeRequestType.LEAVE:
      return 'Đơn xin nghỉ phép đã được duyệt';
    case EmployeeRequestType.OVERTIME:
      return 'Đơn làm thêm giờ đã được duyệt';
    case EmployeeRequestType.ATTENDANCE_ADJUSTMENT:
      return 'Đơn giải trình/bổ sung công đã được duyệt';
    case EmployeeRequestType.SHIFT_REGISTRATION:
      return 'Đăng ký ca làm việc đã được duyệt';
    case EmployeeRequestType.SHIFT_SWAP:
      return 'Đơn đổi ca đã được duyệt';
    case EmployeeRequestType.BUSINESS_TRIP:
      return 'Đơn đi công tác đã được duyệt';
    case EmployeeRequestType.EQUIPMENT:
      return 'Yêu cầu cấp thiết bị đã được duyệt';
    default:
      return 'Yêu cầu đã được duyệt';
  }
}

function getRequestRejectTitle(type: EmployeeRequestType | string, title?: string): string {
  if (title?.includes('[LÀM BÙ]') || type === 'COMPENSATORY_WORK') return 'Đơn làm bù bị từ chối';
  if (title?.includes('[TẠM ỨNG CHI PHÍ]') || type === 'WORK_ADVANCE') return 'Đề nghị tạm ứng chi phí bị từ chối';
  if (title?.includes('[ACCOUNT_DELETION]')) return 'Yêu cầu xóa tài khoản bị từ chối';
  switch (type) {
    case EmployeeRequestType.PURCHASE:
      return 'Đề xuất mua sắm bị từ chối';
    case EmployeeRequestType.ADVANCE:
      return 'Yêu cầu tạm ứng bị từ chối';
    case EmployeeRequestType.EXPENSE:
      return 'Yêu cầu thanh toán bị từ chối';
    case EmployeeRequestType.LATE_ARRIVAL:
      return 'Đơn xin đi muộn bị từ chối';
    case EmployeeRequestType.EARLY_LEAVE:
      return 'Đơn xin về sớm bị từ chối';
    case EmployeeRequestType.LEAVE:
      return 'Đơn xin nghỉ phép bị từ chối';
    case EmployeeRequestType.OVERTIME:
      return 'Đơn làm thêm giờ bị từ chối';
    case EmployeeRequestType.ATTENDANCE_ADJUSTMENT:
      return 'Đơn giải trình/bổ sung công bị từ chối';
    case EmployeeRequestType.SHIFT_REGISTRATION:
      return 'Đăng ký ca làm việc bị từ chối';
    case EmployeeRequestType.SHIFT_SWAP:
      return 'Đơn đổi ca bị từ chối';
    case EmployeeRequestType.BUSINESS_TRIP:
      return 'Đơn công tác bị từ chối';
    case EmployeeRequestType.EQUIPMENT:
      return 'Yêu cầu thiết bị bị từ chối';
    default:
      return 'Đơn yêu cầu bị từ chối';
  }
}

@Injectable()
export class EmployeeRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: DepartmentScopeService,
    private readonly businessTime: BusinessTimeService,
    private readonly notifications: NotificationsService,
  ) {}

  private isWorkAdvanceRecord(type: EmployeeRequestType | string, meta?: any): boolean {
    return (type === EmployeeRequestType.OTHER || type === 'WORK_ADVANCE') && meta?.requestType === 'WORK_ADVANCE';
  }

  private isFinancialRecord(type: EmployeeRequestType | string, meta?: any): boolean {
    return (
      type === EmployeeRequestType.ADVANCE ||
      type === EmployeeRequestType.EXPENSE ||
      type === EmployeeRequestType.PURCHASE ||
      this.isWorkAdvanceRecord(type, meta)
    );
  }

  private async assertMonthlyAttendanceQuota(
    actor: AuthenticatedUser,
    targetDateStr: string,
    kind: 'LATE' | 'EARLY',
  ): Promise<void> {
    const upperRoles = new Set(['ADMIN', 'SUPER_ADMIN', 'DIRECTOR', 'CEO']);
    const isExempt =
      this.scope.isGlobalAdmin(actor) ||
      this.scope.isRegionAdmin(actor) ||
      (actor.roles || []).some((r) => upperRoles.has(r.toUpperCase()));
    if (isExempt) return;

    const MAX_REQUESTS_PER_MONTH = 5;
    const targetMoment = moment.tz(targetDateStr, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh');
    const targetMonthKey = targetMoment.format('YYYY-MM');

    const targetRequestType =
      kind === 'LATE' ? EmployeeRequestType.LATE_ARRIVAL : EmployeeRequestType.EARLY_LEAVE;

    const candidateRequests = await this.prisma.employeeRequest.findMany({
      where: {
        userId: actor.userId,
        type: targetRequestType,
        status: {
          in: [EmployeeRequestStatus.PENDING, EmployeeRequestStatus.APPROVED],
        },
      },
      select: {
        id: true,
        createdAt: true,
        attachmentMetadata: true,
      },
    });

    const countInMonth = candidateRequests.filter((req) => {
      const reqMeta = (req.attachmentMetadata as Record<string, any> | null) ?? {};
      const rawDate =
        reqMeta.fromDate ||
        reqMeta.workDate ||
        reqMeta.rawOtDate ||
        reqMeta.startTime ||
        req.createdAt;
      const reqMonthKey = moment.tz(rawDate, 'Asia/Ho_Chi_Minh').format('YYYY-MM');
      return reqMonthKey === targetMonthKey;
    }).length;

    if (countInMonth >= MAX_REQUESTS_PER_MONTH) {
      const errorCode =
        kind === 'LATE' ? 'MAX_LATE_REQUESTS_PER_MONTH' : 'MAX_EARLY_REQUESTS_PER_MONTH';
      const label = kind === 'LATE' ? 'đi muộn' : 'về sớm';
      throw badRequest(
        errorCode,
        `Bạn đã đạt giới hạn tối đa ${MAX_REQUESTS_PER_MONTH} đơn xin ${label} trong tháng ${targetMoment.format('MM/YYYY')}.`,
      );
    }
  }

  async create(dto: CreateEmployeeRequestDto, actor: AuthenticatedUser) {
    const departmentId = await this.scope.getPrimaryDepartmentId(actor.userId);
    this.assertFinancialRequest(dto);
    const isAccountDeletion = (dto.type as string) === 'ACCOUNT_DELETION';

    // Last Admin Protection Rule
    if (isAccountDeletion && actor.roles.includes('ADMIN')) {
      const activeAdminCount = await this.prisma.user.count({
        where: {
          accountStatus: 'ACTIVE',
          isActive: true,
          deletedAt: null,
          roles: {
            some: {
              role: { code: 'ADMIN' },
            },
          },
        },
      });

      if (activeAdminCount <= 1) {
        throw badRequest(
          'LAST_ADMIN_PROTECTION',
          'Không thể xóa tài khoản. Bạn hiện là Quản trị viên (Admin) duy nhất còn hoạt động trong hệ thống. Vui lòng phân quyền Admin cho một thành viên khác trước khi rời đi.',
        );
      }
    }

    const isCompensatoryWork = (dto.type as string) === 'COMPENSATORY_WORK' || dto.title?.includes('[LÀM BÙ]');
    const isWorkAdvance =
      (dto.type as string) === 'WORK_ADVANCE' ||
      (dto.attachmentMetadata as any)?.requestType === 'WORK_ADVANCE';
    const requestType =
      isAccountDeletion || isCompensatoryWork || isWorkAdvance ? EmployeeRequestType.OTHER : dto.type;
    let requestTitle = dto.title;
    if (isAccountDeletion && !dto.title.includes('[ACCOUNT_DELETION]')) {
      requestTitle = `[ACCOUNT_DELETION] ${dto.title}`;
    } else if (isCompensatoryWork && (!dto.title || dto.title.trim() === '' || !dto.title.includes('[LÀM BÙ]'))) {
      const meta: any = dto.attachmentMetadata || {};
      const targetDate = meta.targetLeaveDate
        ? moment.tz(meta.targetLeaveDate, 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')
        : '';
      const compDate = meta.compensatoryDate
        ? moment.tz(meta.compensatoryDate, 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')
        : '';
      const shiftName = meta.compensatoryShiftName || (meta.missedHours ? `${meta.missedHours}h` : 'ca làm');
      requestTitle = `[LÀM BÙ] Làm bù ${shiftName}${compDate ? ` ngày ${compDate}` : ''}${targetDate ? ` cho ngày ${targetDate}` : ''}`;
    } else if (dto.type === EmployeeRequestType.BUSINESS_TRIP && (!dto.title || dto.title.trim() === '' || dto.title === 'Công tác' || dto.title === 'Yêu cầu')) {
      const meta: any = dto.attachmentMetadata || {};
      const loc = meta.location || 'Ngoài công ty';
      const fromD = meta.fromDate
        ? moment.tz(meta.fromDate, 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')
        : '';
      const toD = meta.toDate
        ? moment.tz(meta.toDate, 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')
        : fromD;
      requestTitle = `Công tác: ${loc}${fromD ? ` (${fromD}${toD && toD !== fromD ? ` -> ${toD}` : ''})` : ''}`;
    } else if (dto.type === EmployeeRequestType.OVERTIME && (!dto.title || dto.title.trim() === '' || dto.title === 'Làm thêm giờ' || dto.title === 'Yêu cầu')) {
      const meta: any = dto.attachmentMetadata || {};
      const rawDate = meta.fromDate || meta.workDate || meta.rawOtDate || (meta.startTime ? moment.tz(meta.startTime, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD') : '');
      const dateStr = rawDate
        ? moment.tz(rawDate, 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')
        : '';
      const startStr = meta.startTime
        ? moment.tz(meta.startTime, 'Asia/Ho_Chi_Minh').format('HH:mm')
        : '';
      const endStr = meta.endTime
        ? moment.tz(meta.endTime, 'Asia/Ho_Chi_Minh').format('HH:mm')
        : '';
      requestTitle = `[LÀM THÊM GIỜ]${dateStr ? ` Ngày ${dateStr}` : ''}${startStr && endStr ? ` (${startStr} - ${endStr})` : ''}`;
    } else if (dto.type === EmployeeRequestType.LEAVE && (!dto.title || dto.title.trim() === '' || dto.title === 'Nghỉ phép' || dto.title === 'Yêu cầu')) {
      const meta: any = dto.attachmentMetadata || {};
      const leaveType = meta.leaveType || 'Nghỉ phép';
      const rawDate = meta.fromDate || meta.workDate || meta.rawOtDate || (meta.startTime ? moment.tz(meta.startTime, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD') : '');
      const dateStr = rawDate
        ? moment.tz(meta.fromDate, 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')
        : '';
      let timePart = '';
      if (meta.leaveDurationType === 'Theo giờ' && meta.startTime && meta.endTime) {
        const startStr = moment.tz(meta.startTime, 'Asia/Ho_Chi_Minh').format('HH:mm');
        const endStr = moment.tz(meta.endTime, 'Asia/Ho_Chi_Minh').format('HH:mm');
        timePart = ` (${startStr} - ${endStr})`;
      } else if (['1/2 ngày', 'Nửa ngày'].includes(meta.leaveDurationType)) {
        timePart = meta.startTime ? ` (${moment.tz(meta.startTime, 'Asia/Ho_Chi_Minh').format('HH:mm')})` : ' (Nửa ngày)';
      }
      requestTitle = `[NGHỈ PHÉP] ${leaveType}${timePart}${dateStr ? ` - ${dateStr}` : ''}`;
    }

    const isFinancial =
      dto.type === EmployeeRequestType.ADVANCE ||
      dto.type === EmployeeRequestType.EXPENSE ||
      dto.type === EmployeeRequestType.PURCHASE ||
      isWorkAdvance;
    const isAdvance = dto.type === EmployeeRequestType.ADVANCE;

    let leaderId: string | undefined;
    let isCskhDept = false;
    let isSouthRegion = false;
    let isHrDept = false;
    if (departmentId && !isAccountDeletion) {
      const dept = await this.prisma.department.findUnique({
        where: { id: departmentId },
        select: {
          leaderUserId: true,
          name: true,
          code: true,
          description: true,
          branch: { select: { region: { select: { code: true, name: true } } } },
        },
      });
      if (dept?.leaderUserId) {
        leaderId = dept.leaderUserId;
      }
      isCskhDept = this.isCskhDepartmentName(dept?.name, dept?.description);
      const regionCode = (dept?.branch?.region?.code || '').toUpperCase();
      const regionName = (dept?.branch?.region?.name || '').toLowerCase();
      isSouthRegion = regionCode === 'MIEN_NAM' || regionName.includes('miền nam');
      const dName = (dept?.name || '').toLowerCase();
      const dCode = (dept?.code || '').toUpperCase();
      isHrDept = dName.includes('nhân sự') || dName.includes('hành chính') || dCode.includes('HCNS') || dCode === 'HR';
    }

    const isCreatorLeader = (leaderId && leaderId === actor.userId) || actor.roles.includes('LEADER');
    const hasVat = Boolean((dto.attachmentMetadata as any)?.hasVat);
    const amountVal = Number(dto.amount || 0);
    const NON_VAT_ADMIN_THRESHOLD = 2000000; // 2.000.000 VNĐ theo sơ đồ (Trên 2tr: A Kiên)

    // Bỏ toàn bộ điều kiện ràng buộc khi tạo Đơn Nghỉ Phép (LEAVE) đối với mọi trường hợp theo yêu cầu

    // Kiểm tra quy định cho Đơn Làm bù (COMPENSATORY_WORK)
    if (isCompensatoryWork) {
      if (!dto.referenceId) {
        throw badRequest(
          'MISSING_LEAVE_REFERENCE',
          'Vui lòng chọn đơn nghỉ phép đã được phê duyệt để thực hiện làm bù.',
        );
      }

      const referencedLeave = await this.prisma.employeeRequest.findUnique({
        where: { id: dto.referenceId },
      });
      if (!referencedLeave || referencedLeave.userId !== actor.userId) {
        throw badRequest('INVALID_LEAVE_REFERENCE', 'Đơn nghỉ phép tham chiếu không hợp lệ hoặc không thuộc về bạn.');
      }
      if (referencedLeave.status !== EmployeeRequestStatus.APPROVED) {
        throw badRequest(
          'LEAVE_NOT_APPROVED',
          'Đơn nghỉ phép tham chiếu chưa được phê duyệt. Chỉ đơn đã duyệt mới được làm bù.',
        );
      }

      const existingActiveComp = await this.prisma.employeeRequest.findFirst({
        where: {
          referenceId: dto.referenceId,
          status: { in: [EmployeeRequestStatus.PENDING, EmployeeRequestStatus.APPROVED] },
        },
      });
      if (existingActiveComp) {
        throw badRequest(
          'COMPENSATORY_ALREADY_EXISTS',
          'Đơn nghỉ phép này đã có đơn làm bù đang chờ duyệt hoặc đã được phê duyệt.',
        );
      }

      // Nghiêm cấm làm bù chéo tháng: Ngày làm bù và Ngày nghỉ phải trong cùng một tháng (theo múi giờ Việt Nam Asia/Ho_Chi_Minh)
      const meta: any = dto.attachmentMetadata || {};
      const targetM = meta.targetLeaveDate
        ? moment.tz(meta.targetLeaveDate, 'Asia/Ho_Chi_Minh')
        : null;

      const compShifts: Array<{ date: string; shiftId: string; shiftName?: string; rate?: number }> =
        Array.isArray(meta.compensationShifts) && meta.compensationShifts.length > 0
          ? meta.compensationShifts
          : (meta.compensatoryDate
            ? [{ date: meta.compensatoryDate, shiftId: meta.compensatoryShiftId, shiftName: meta.compensatoryShiftName }]
            : []);

      if (compShifts.length === 0) {
        throw badRequest('MISSING_COMPENSATORY_DATE', 'Vui lòng chọn ngày và ca làm bù.');
      }

      if (compShifts.length > 2) {
        throw badRequest('EXCEEDED_MAX_COMPENSATORY_DAYS', 'Hệ thống chỉ cho phép chia lịch làm bù tối đa 2 ngày.');
      }

      if (targetM) {
        for (const s of compShifts) {
          if (!s.date) continue;
          const compM = moment.tz(s.date, 'Asia/Ho_Chi_Minh');
          if (targetM.month() !== compM.month() || targetM.year() !== compM.year()) {
            throw badRequest(
              'CROSS_MONTH_COMPENSATORY_NOT_ALLOWED',
              `Ngày làm bù (${compM.format('DD/MM/YYYY')}) và ngày nghỉ (${targetM.format('DD/MM/YYYY')}) phải nằm trong cùng một tháng. Hệ thống công ty không cho phép làm bù chéo tháng.`,
            );
          }
        }
      }

      if (compShifts.length === 2) {
        const d1 = moment.tz(compShifts[0].date, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD');
        const d2 = moment.tz(compShifts[1].date, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD');
        if (d1 === d2) {
          throw badRequest('DUPLICATE_COMP_DATE', 'Hai ca làm bù phải được chọn vào 2 ngày khác nhau (do mỗi ngày chỉ được phân công 1 ca).');
        }
      }
    }

    // Kiểm tra quy định cho Đơn Đi muộn (LATE_ARRIVAL), Về sớm (EARLY_LEAVE) và Giải trình công (ATTENDANCE_ADJUSTMENT)
    if (
      dto.type === EmployeeRequestType.LATE_ARRIVAL ||
      dto.type === EmployeeRequestType.EARLY_LEAVE ||
      dto.type === EmployeeRequestType.ATTENDANCE_ADJUSTMENT
    ) {
      const meta: any = dto.attachmentMetadata || {};
      const expType = meta.explanationType || '';
      const isLateCheck =
        dto.type === EmployeeRequestType.LATE_ARRIVAL ||
        expType === 'Check-in muộn' ||
        expType === 'Check-in muộn & Check-out sớm';
      const isEarlyCheck =
        dto.type === EmployeeRequestType.EARLY_LEAVE ||
        expType === 'Check-out sớm' ||
        expType === 'Check-in muộn & Check-out sớm';

      if (
        dto.type === EmployeeRequestType.LATE_ARRIVAL ||
        dto.type === EmployeeRequestType.EARLY_LEAVE
      ) {
        const quotaRawDate =
          meta.fromDate ||
          meta.workDate ||
          meta.rawOtDate ||
          (meta.startTime ? moment.tz(meta.startTime, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD') : '');
        const quotaDateStr = quotaRawDate
          ? moment.tz(quotaRawDate, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD')
          : moment.tz('Asia/Ho_Chi_Minh').format('YYYY-MM-DD');
        if (dto.type === EmployeeRequestType.LATE_ARRIVAL) {
          await this.assertMonthlyAttendanceQuota(actor, quotaDateStr, 'LATE');
        } else {
          await this.assertMonthlyAttendanceQuota(actor, quotaDateStr, 'EARLY');
        }
      }

      if (isLateCheck || isEarlyCheck) {
        const rawDate = meta.fromDate || meta.workDate || meta.rawOtDate || (meta.startTime ? moment.tz(meta.startTime, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD') : '');
      const dateStr = rawDate
          ? moment.tz(rawDate, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD')
          : (meta.workDate || moment.tz('Asia/Ho_Chi_Minh').format('YYYY-MM-DD'));

        const startOfDay = moment.tz(dateStr, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh').startOf('day').toDate();
        const endOfDay = moment.tz(dateStr, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh').endOf('day').toDate();

        // 1. Kiểm tra nhân viên có ca làm việc được phân công vào ngày này không
        let shiftAssignment = await this.prisma.shiftAssignment.findFirst({
          where: {
            userId: actor.userId,
            workDate: { gte: startOfDay, lte: endOfDay },
            status: ShiftAssignmentStatus.ASSIGNED,
          },
          include: { shift: true },
        });

        if (meta.shiftId) {
          const matchedByShift = await this.prisma.shiftAssignment.findFirst({
            where: {
              userId: actor.userId,
              shiftId: meta.shiftId,
              workDate: { gte: startOfDay, lte: endOfDay },
              status: ShiftAssignmentStatus.ASSIGNED,
            },
            include: { shift: true },
          });
          if (matchedByShift) {
            shiftAssignment = matchedByShift;
          }
        }

        const shift = shiftAssignment?.shift;
        if (!shift) {
          const formattedDate = moment.tz(dateStr, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY');
          throw badRequest(
            'NO_SHIFT_ASSIGNMENT',
            `Bạn không có ca làm việc nào được phân công vào ngày ${formattedDate}. Không thể tạo đơn ${isLateCheck ? 'đi muộn' : 'về sớm'}.`,
          );
        }

        // 2. Kiểm tra giờ vào / ra thực tế phải nằm trong ca làm việc
        const parseTimeToMinutes = (t: string): number => {
          const parts = t.split(':');
          return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
        };

        const shiftStartMins = parseTimeToMinutes(shift.startTime);
        const shiftEndMins = parseTimeToMinutes(shift.endTime);
        const isOvernight = shiftEndMins <= shiftStartMins;
        const shiftEndNorm = isOvernight ? shiftEndMins + 1440 : shiftEndMins;

        if (isLateCheck) {
          const timeVal = meta.startTime || meta.requestedCheckInAt;
          if (!timeVal) {
            throw badRequest('MISSING_START_TIME', 'Vui lòng nhập giờ vào thực tế.');
          }
          const timeStr = moment.tz(timeVal, 'Asia/Ho_Chi_Minh').format('HH:mm');
          const rawMins = parseTimeToMinutes(timeStr);
          let timeNorm = rawMins;
          if (isOvernight && rawMins <= shiftEndMins) {
            timeNorm = rawMins + 1440;
          }

          if (timeNorm <= shiftStartMins) {
            throw badRequest(
              'INVALID_LATE_TIME',
              `Giờ vào thực tế (${timeStr}) phải sau giờ bắt đầu ca (${shift.startTime}). Bạn đến trước hoặc đúng giờ ca làm nên không phải đi muộn.`,
            );
          }
          if (timeNorm >= shiftEndNorm) {
            throw badRequest(
              'INVALID_LATE_TIME',
              `Giờ vào thực tế (${timeStr}) phải trước giờ kết thúc ca (${shift.endTime}). Giờ vào thực tế phải nằm trong khung giờ ca làm việc.`,
            );
          }
          const lateMinutes = timeNorm - shiftStartMins;
          // Chỉ giữ giới hạn tối đa 60 phút đối với phòng Live; các phòng ban khác không giới hạn số phút đi muộn (miễn trong khung giờ ca)
          if (dto.type === EmployeeRequestType.LATE_ARRIVAL && lateMinutes > 60) {
            const liveMembership = await this.prisma.departmentMember.findFirst({
              where: {
                userId: actor.userId,
                leftAt: null,
                department: {
                  OR: [
                    { name: { contains: 'live', mode: 'insensitive' } },
                    { code: { contains: 'live', mode: 'insensitive' } },
                  ],
                },
              },
              select: { id: true },
            });
            if (liveMembership) {
              throw badRequest(
                'MAX_LATE_MINUTES_EXCEEDED',
                `Thời gian xin đi muộn tối đa là 60 phút (1 giờ) so với giờ bắt đầu ca (${shift.startTime}). Hiện tại bạn đang đăng ký muộn ${lateMinutes} phút.`,
              );
            }
          }
        }

        if (isEarlyCheck) {
          const timeVal = meta.endTime || meta.requestedCheckOutAt;
          if (!timeVal) {
            throw badRequest('MISSING_END_TIME', 'Vui lòng nhập giờ ra thực tế.');
          }
          const timeStr = moment.tz(timeVal, 'Asia/Ho_Chi_Minh').format('HH:mm');
          const rawMins = parseTimeToMinutes(timeStr);
          let timeNorm = rawMins;
          if (isOvernight && rawMins <= shiftEndMins) {
            timeNorm = rawMins + 1440;
          }

          if (timeNorm <= shiftStartMins) {
            throw badRequest(
              'INVALID_EARLY_TIME',
              `Giờ ra thực tế (${timeStr}) phải sau giờ bắt đầu ca (${shift.startTime}). Giờ ra không thể trước khi ca bắt đầu.`,
            );
          }
          if (timeNorm >= shiftEndNorm) {
            throw badRequest(
              'INVALID_EARLY_TIME',
              `Giờ ra thực tế (${timeStr}) phải trước giờ kết thúc ca (${shift.endTime}). Bạn về đúng hoặc sau giờ kết thúc ca nên không phải về sớm.`,
            );
          }
          const earlyMinutes = shiftEndNorm - timeNorm;
          if (dto.type === EmployeeRequestType.EARLY_LEAVE && earlyMinutes > 30) {
            throw badRequest(
              'MAX_EARLY_MINUTES_EXCEEDED',
              `Thời gian xin về sớm tối đa là 30 phút so với giờ kết thúc ca (${shift.endTime}). Hiện tại bạn đang đăng ký về sớm ${earlyMinutes} phút.`,
            );
          }
        }
      }
    }

    // Xử lý riêng cho Giấy Đề Nghị Tạm Ứng chi phí phòng ban (Mẫu 01 - WORK_ADVANCE)
    if (isWorkAdvance) {
      if (!isCreatorLeader) {
        throw forbidden(
          'LEADER_ONLY_WORK_ADVANCE',
          'Chỉ Trưởng bộ phận (Leader phòng ban) mới có quyền tạo Đề nghị tạm ứng chi phí.',
        );
      }
      const workMeta = (dto.attachmentMetadata as Record<string, any> | undefined) ?? {};
      const purpose = String(workMeta.purpose || dto.content || '').trim();
      if (!purpose) {
        throw badRequest('WORK_ADVANCE_PURPOSE_REQUIRED', 'Vui lòng nhập mục đích tạm ứng.');
      }
      if (amountVal <= 0) {
        throw badRequest('INVALID_ADVANCE_AMOUNT', 'Số tiền đề nghị tạm ứng phải lớn hơn 0.');
      }
      if (workMeta.commitmentAccepted === false) {
        throw badRequest('COMMITMENT_REQUIRED', 'Vui lòng xác nhận cam kết sử dụng khoản tạm ứng đúng mục đích.');
      }
      if (!requestTitle || requestTitle === 'Tạm ứng chi phí' || requestTitle === 'Yêu cầu') {
        requestTitle = `[TẠM ỨNG CHI PHÍ] ${purpose.slice(0, 70)}`;
      }
    }

    // Xử lý riêng cho Đơn Tạm ứng Lương (ADVANCE) - Leader sẽ trực tiếp xét duyệt
    if (isAdvance) {
      if (amountVal <= 0) {
        throw badRequest('INVALID_ADVANCE_AMOUNT', 'Số tiền tạm ứng lương phải lớn hơn 0');
      }

      if (!requestTitle || requestTitle === 'Tạm ứng' || requestTitle === 'Yêu cầu') {
        const n = new Date();
        requestTitle = `[TẠM ỨNG LƯƠNG] Đề xuất tạm ứng lương tháng ${n.getMonth() + 1}/${n.getFullYear()}`;
      }
    }

    const isPurchase = requestType === EmployeeRequestType.PURCHASE;
    let initialStage = 'PENDING';
    let isSouthAdminFirstAdvance = false;
    if (isFinancial) {
      if (isWorkAdvance) {
        // Giấy đề nghị tạm ứng chi phí (Mẫu 01): Leader phòng ban đề xuất -> Leader HR duyệt -> Leader Kế toán duyệt & giải ngân
        initialStage = 'PENDING_HR';
      } else if (isAdvance) {
        if (isSouthRegion) {
          if (isHrDept) {
            // Phòng Hành chính Nhân sự ở Miền Nam: chuyển thẳng Kế toán trưởng duyệt và giải ngân luôn
            initialStage = 'PENDING_ACCOUNTANT';
          } else {
            // Các phòng ban Miền Nam (trừ HCNS): bất kỳ Nhân viên hay Leader tạo đều do Admin Miền Nam duyệt trước rồi mới chuyển Kế toán
            initialStage = 'PENDING_LEADER';
            isSouthAdminFirstAdvance = true;
          }
        } else {
          // Miền Bắc: giữ nguyên Nhân viên -> Leader duyệt -> Kế toán; Leader tạo -> thẳng Kế toán
          initialStage = isCreatorLeader ? 'PENDING_ACCOUNTANT' : 'PENDING_LEADER';
        }
      } else if (isPurchase || requestType === EmployeeRequestType.EXPENSE) {
        // Đơn Giải ngân (Mua sắm & Thanh toán):
        // Nếu chính Leader đề xuất -> Chuyển thẳng HR tiếp nhận & đối chứng (PENDING_HR)
        // Nếu Nhân viên đề xuất -> Leader duyệt bước 1 (PENDING_LEADER)
        initialStage = isCreatorLeader ? 'PENDING_HR' : 'PENDING_LEADER';
      } else {
        initialStage = 'PENDING_LEADER';
      }
    }

    const attachmentMetadata = {
      ...(typeof dto.attachmentMetadata === 'object' && dto.attachmentMetadata !== null ? dto.attachmentMetadata : {}),
      ...(Array.isArray(dto.images) && dto.images.length > 0 ? { images: dto.images } : {}),
      ...(typeof dto.hasVat === 'boolean' ? { hasVat: dto.hasVat } : {}),
      ...(isCompensatoryWork ? { requestType: 'COMPENSATORY_WORK' } : {}),
      ...(isWorkAdvance ? { requestType: 'WORK_ADVANCE' } : {}),
      ...(isFinancial
        ? {
            stage: initialStage,
            approvalSteps: [],
            ...(isSouthAdminFirstAdvance ? { adminOnlyFirst: true } : {}),
          }
        : {}),
    };

    const request = await this.prisma.employeeRequest.create({
      data: {
        userId: actor.userId,
        departmentId,
        type: requestType,
        title: requestTitle,
        content: dto.content,
        amount: dto.amount,
        attachmentMetadata: attachmentMetadata as Prisma.InputJsonValue | undefined,
        referenceId: dto.referenceId,
      },
      include: {
        user: { select: { profile: { select: { fullName: true } } } },
      },
    });

    // Notify the target roles based on stage
    let targetUserIds: string[] = [];
    if (isAccountDeletion) {
      targetUserIds = await this.findRelevantAdminUserIds(departmentId, this.prisma);
    } else if (initialStage === 'PENDING_LEADER') {
      if (isSouthAdminFirstAdvance) {
        targetUserIds = (await this.findRelevantAdminUserIds(departmentId, this.prisma)).filter(
          (id) => id !== actor.userId,
        );
      } else if (leaderId && leaderId !== actor.userId) {
        targetUserIds = [leaderId];
      } else {
        // Fallback khi phòng ban chưa có Leader:
        // Đề xuất mua sắm -> HR; Tạm ứng -> Kế toán; Chi tiêu khác -> Kế toán & Admin
        if (isPurchase) {
          targetUserIds = await this.findHrUserIds(this.prisma);
        } else if (isAdvance) {
          targetUserIds = await this.findAccountantUserIds(this.prisma);
        } else {
          const [accIds, adminIds] = await Promise.all([
            this.findAccountantUserIds(this.prisma),
            this.findRelevantAdminUserIds(departmentId, this.prisma),
          ]);
          targetUserIds = Array.from(new Set([...accIds, ...adminIds]));
        }
        targetUserIds = targetUserIds.filter((id) => id !== actor.userId);
      }
    } else if (initialStage === 'PENDING_ADMIN') {
      targetUserIds = await this.findRelevantAdminUserIds(departmentId, this.prisma);
    } else if (initialStage === 'PENDING_ACCOUNTANT') {
      targetUserIds = (await this.findAccountantUserIds(this.prisma)).filter((id) => id !== actor.userId);
    } else if (initialStage === 'PENDING_HR') {
      targetUserIds = await this.findHrUserIds(this.prisma);
    } else if (initialStage === 'PENDING') {
      const isOt150Plus =
        (dto.type === EmployeeRequestType.OVERTIME || (dto.type as string) === 'OVERTIME') &&
        Number((dto.attachmentMetadata as any)?.proposedPercent || (dto.attachmentMetadata as any)?.percent || (dto.attachmentMetadata as any)?.rate || 100) >= 150;

      if (isOt150Plus) {
        // Đơn OT >= 150%: thuộc thẩm quyền HR, Admin miền phụ trách, Ban Giám Đốc và Leader CSKH (nếu thuộc phòng CSKH)
        const [hrIds, adminIds] = await Promise.all([
          this.findHrUserIds(this.prisma),
          this.findRelevantAdminUserIds(departmentId, this.prisma),
        ]);
        const cskhLeaderIds = isCskhDept && leaderId ? [leaderId] : [];
        targetUserIds = Array.from(new Set([...hrIds, ...adminIds, ...cskhLeaderIds])).filter((id) => id !== actor.userId);
      } else if (leaderId && leaderId !== actor.userId) {
        targetUserIds = [leaderId];
      } else {
        const [hrIds, adminIds] = await Promise.all([
          this.findHrUserIds(this.prisma),
          this.findRelevantAdminUserIds(departmentId, this.prisma),
        ]);
        targetUserIds = Array.from(new Set([...hrIds, ...adminIds])).filter((id) => id !== actor.userId);
      }
    }

    if (targetUserIds.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        const notif = await this.notifications.createForUsers(
          tx as any,
          targetUserIds,
          {
            type: 'SYSTEM' as NotificationType,
            title: getRequestCreateTitle(dto.type, request.title),
            body: `${request.user?.profile?.fullName || 'Nhân viên'} vừa gửi yêu cầu: ${request.title}`,
            metadata: { requestId: request.id },
          },
        );
        if (notif) this.notifications.emitCreated(notif);
      });
    }

    return request;
  }

  async findAll(actor: AuthenticatedUser, departmentId?: string, status?: EmployeeRequestStatus) {
    const isAccountant = await this.isAccountantActor(actor);
    const isHr = await this.isHrActor(actor);
    const isRegionAdmin = this.scope.isRegionAdmin(actor);
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !isRegionAdmin) || this.scope.isGlobalAdmin(actor);

    let where: Prisma.EmployeeRequestWhereInput = {};

    if (isRegionAdmin) {
      const visibleDepartmentIds = (await this.scope.getVisibleDepartmentIds(actor)) ?? [];
      if (departmentId) {
        if (!visibleDepartmentIds.includes(departmentId)) {
          throw forbidden('FORBIDDEN_DEPARTMENT_SCOPE', 'Bạn không có quyền truy cập phòng ban này');
        }
        where = { departmentId };
      } else {
        where = {
          departmentId: {
            in: visibleDepartmentIds.length > 0 ? visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'],
          },
        };
      }
    } else if (isGlobalAdmin) {
      if (departmentId) {
        where = { departmentId };
      }
    } else if (isHr && isAccountant) {
      // User has BOTH HR and Accountant permissions (or HCNS dept with accounting duties):
      // Can see ALL requests (both financial and non-financial) company-wide
      if (departmentId) {
        where = { departmentId };
      }
    } else if (isHr) {
      // HR: manages all non-financial requests across company,
      // PLUS all requests in their own department(s)
      const ledDeptIds = await this.scope.getLedDepartmentIds(actor);
      const ownDeptIds = [...ledDeptIds];
      try {
        const primaryDeptId = await this.scope.getPrimaryDepartmentId(actor.userId);
        if (primaryDeptId && !ownDeptIds.includes(primaryDeptId)) {
          ownDeptIds.push(primaryDeptId);
        }
      } catch {}

      const hrAccessibleTypes: EmployeeRequestType[] = [
        EmployeeRequestType.LEAVE,
        EmployeeRequestType.ATTENDANCE_ADJUSTMENT,
        EmployeeRequestType.BUSINESS_TRIP,
        EmployeeRequestType.OVERTIME,
        EmployeeRequestType.EQUIPMENT,
        EmployeeRequestType.OTHER,
        EmployeeRequestType.PURCHASE,
        EmployeeRequestType.EXPENSE,
        EmployeeRequestType.ADVANCE,
        EmployeeRequestType.LATE_ARRIVAL,
        EmployeeRequestType.EARLY_LEAVE,
        EmployeeRequestType.SHIFT_REGISTRATION,
        EmployeeRequestType.SHIFT_SWAP,
      ];

      if (departmentId) {
        if (ownDeptIds.includes(departmentId)) {
          where = { departmentId };
        } else {
          where = {
            departmentId,
            type: { in: hrAccessibleTypes },
          };
        }
      } else {
        const orConditions: Prisma.EmployeeRequestWhereInput[] = [
          { type: { in: hrAccessibleTypes } },
        ];
        if (ownDeptIds.length > 0) {
          orConditions.push({ departmentId: { in: ownDeptIds } });
        }
        where = { OR: orConditions };
      }
    } else if (isAccountant) {
      // Accountant:
      // - Kế toán trưởng / người có quyền duyệt (employee.request.approve): xem toàn bộ đơn tài chính + phòng ban mình.
      // - Kế toán lương (ACCOUNTANT_PAYROLL) không có quyền duyệt: chỉ xem đơn Tạm ứng lương (ADVANCE).
      const hasApprovePermission = actor.permissions?.includes('employee.request.approve') ?? false;
      const isAccLead = await this.isAccountantLeadActor(actor);
      const isPayrollAcc = await this.isPayrollAccountantActor(actor);

      if (!hasApprovePermission && !isAccLead && !isPayrollAcc) {
        throw forbidden('FORBIDDEN', 'Bạn không có quyền xem danh sách yêu cầu');
      }

      if (!hasApprovePermission && !isAccLead && isPayrollAcc) {
        where = {
          ...(departmentId ? { departmentId } : {}),
          type: EmployeeRequestType.ADVANCE,
        };
      } else {
        const ledDeptIds = await this.scope.getLedDepartmentIds(actor);
        const ownDeptIds = [...ledDeptIds];
        try {
          const primaryDeptId = await this.scope.getPrimaryDepartmentId(actor.userId);
          if (primaryDeptId && !ownDeptIds.includes(primaryDeptId)) {
            ownDeptIds.push(primaryDeptId);
          }
        } catch {}

        const financialTypes: EmployeeRequestType[] = [
          EmployeeRequestType.ADVANCE,
          EmployeeRequestType.EXPENSE,
          EmployeeRequestType.PURCHASE,
        ];

        const financialWhere: Prisma.EmployeeRequestWhereInput = {
          OR: [
            { type: { in: financialTypes } },
            {
              type: EmployeeRequestType.OTHER,
              attachmentMetadata: { path: ['requestType'], equals: 'WORK_ADVANCE' },
            },
          ],
        };

        if (departmentId) {
          if (ownDeptIds.includes(departmentId)) {
            where = { departmentId };
          } else {
            where = {
              AND: [{ departmentId }, financialWhere],
            };
          }
        } else {
          const orConditions: Prisma.EmployeeRequestWhereInput[] = [financialWhere];
          if (ownDeptIds.length > 0) {
            orConditions.push({ departmentId: { in: ownDeptIds } });
          }
          where = { OR: orConditions };
        }
      }
    } else {
      const visibleDepartmentIds = await this.scope.getVisibleDepartmentIds(actor);
      const departmentFilter = this.departmentFilter(departmentId, visibleDepartmentIds);
      if (departmentFilter) {
        where = { departmentId: departmentFilter };
      }
    }

    const finalWhere: Prisma.EmployeeRequestWhereInput = status
      ? { AND: [where, { status }] }
      : where;

    const items = await this.prisma.employeeRequest.findMany({
      where: finalWhere,
      include: {
        user: {
          select: {
            id: true,
            userCode: true,
            phone: true,
            email: true,
            profile: true,
          },
        },
        department: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Cách 2: Kế toán viên chỉ thấy đơn tài chính của phòng ban khác khi Leader đã duyệt xong
    // (tức đã chuyển sang bước PENDING_ACCOUNTANT, PENDING_ADMIN, PENDING_DISBURSEMENT hoặc đã duyệt hoàn tất)
    if (isAccountant && !isGlobalAdmin) {
      const ledDeptIds = await this.scope.getLedDepartmentIds(actor);
      const ownDeptIds = [...ledDeptIds];
      try {
        const primaryDeptId = await this.scope.getPrimaryDepartmentId(actor.userId);
        if (primaryDeptId && !ownDeptIds.includes(primaryDeptId)) {
          ownDeptIds.push(primaryDeptId);
        }
      } catch {}

      return items.filter((item) => {
        // Đơn thuộc phòng ban của chính kế toán: xem đầy đủ theo quy trình nội bộ
        if (item.departmentId && ownDeptIds.includes(item.departmentId)) return true;

        const meta = (typeof item.attachmentMetadata === 'object' && item.attachmentMetadata !== null)
          ? (item.attachmentMetadata as any)
          : {};
        const stage = meta.stage;

        // Nếu đơn của phòng ban khác còn đang chờ Leader duyệt hoặc chờ HR báo giá, ẩn khỏi Kế toán
        if (stage === 'PENDING_LEADER' || stage === 'PENDING_HR' || stage === 'PENDING_HR_PURCHASE') {
          return false;
        }
        return true;
      });
    }

    return items;
  }

  async findOne(id: string, actor: AuthenticatedUser) {
    const request = await this.prisma.employeeRequest.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            userCode: true,
            phone: true,
            email: true,
            profile: {
              select: {
                fullName: true,
                avatarUrl: true,
                position: { select: { name: true } },
              },
            },
          },
        },
        department: { select: { id: true, name: true, leaderUserId: true } },
      },
    });

    if (!request) {
      const ot = await this.prisma.otReport.findUnique({
        where: { id },
        include: {
          user: {
            select: {
              id: true,
              userCode: true,
              phone: true,
              email: true,
              profile: {
                select: {
                  fullName: true,
                  avatarUrl: true,
                  position: { select: { name: true } },
                },
              },
            },
          },
          department: { select: { id: true, name: true, leaderUserId: true } },
          photos: { include: { file: true } },
        },
      });
      if (ot) {
        return {
          id: ot.id,
          userId: ot.userId,
          departmentId: ot.departmentId,
          type: EmployeeRequestType.OVERTIME,
          title: `Báo cáo OT Ca Live • ${ot.otDate ? moment.tz(ot.otDate, 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY') : ''}`,
          content: ot.reason || 'Báo cáo làm thêm ca Live',
          amount: null,
          status: ot.status === 'APPROVED' ? EmployeeRequestStatus.APPROVED : ot.status === 'REJECTED' ? EmployeeRequestStatus.REJECTED : EmployeeRequestStatus.PENDING,
          attachmentMetadata: {
            isLiveOt: true,
            otReportId: ot.id,
            otDate: ot.otDate,
            proposedPercent: ot.proposedPercent,
            validOtMinutes: ot.validOtMinutes,
            photos: ot.photos?.map((p) => p.file?.fileUrl || (p.file as any)?.url) || [],
            images: ot.photos?.map((p) => p.file?.fileUrl || (p.file as any)?.url) || [],
          },
          user: ot.user,
          department: ot.department,
          createdAt: ot.createdAt,
          updatedAt: ot.updatedAt,
        } as any;
      }
      throw notFound('REQUEST_NOT_FOUND', 'Yêu cầu không tồn tại');
    }

    const isOwner = request.userId === actor.userId;
    const isAccountant = await this.isAccountantActor(actor);
    const isHr = await this.isHrActor(actor);
    const isRegionAdmin = this.scope.isRegionAdmin(actor);
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !isRegionAdmin) || this.scope.isGlobalAdmin(actor);
    const isFinancial = this.isFinancialRecord(request.type, request.attachmentMetadata);

    let canView = false;
    if (isOwner || isGlobalAdmin || isHr) {
      canView = true;
    } else if (request.type === EmployeeRequestType.ADVANCE && isAccountant) {
      canView = (await this.isAccountantLeadActor(actor)) || (await this.isPayrollAccountantActor(actor));
    } else if (isFinancial && isAccountant) {
      canView = true;
    } else {
      const targetDeptId = request.departmentId || (await this.scope.getPrimaryDepartmentId(request.userId).catch(() => null));
      if (targetDeptId && (await this.scope.canAccessDepartmentAsync(actor, targetDeptId))) {
        canView = true;
      }
    }

    if (!canView) {
      throw forbidden('FORBIDDEN', 'Bạn không có quyền xem yêu cầu này');
    }

    return request;
  }

  async findMine(actor: AuthenticatedUser, query: EmployeeRequestQueryDto) {
    const isCompensatoryQuery = (query.type as string) === 'COMPENSATORY_WORK';
    const isAccountDeletionQuery = (query.type as string) === 'ACCOUNT_DELETION';

    const where: Prisma.EmployeeRequestWhereInput = {
      userId: actor.userId,
      ...(isCompensatoryQuery
        ? {
            type: EmployeeRequestType.OTHER,
            OR: [
              { title: { contains: '[LÀM BÙ]' } },
              { attachmentMetadata: { path: ['requestType'], equals: 'COMPENSATORY_WORK' } },
            ],
          }
        : isAccountDeletionQuery
        ? {
            type: EmployeeRequestType.OTHER,
            title: { contains: '[ACCOUNT_DELETION]' },
          }
        : query.type
        ? { type: query.type as EmployeeRequestType }
        : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(this.businessTime.inclusiveDateRange(query.fromDate, query.toDate)
        ? { createdAt: this.businessTime.inclusiveDateRange(query.fromDate, query.toDate) }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.employeeRequest.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              userCode: true,
              profile: {
                select: {
                  fullName: true,
                  avatarUrl: true,
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.employeeRequest.count({ where }),
    ]);
    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async approve(id: string, actor: AuthenticatedUser, payload?: ApproveEmployeeRequestDto) {
    const request = await this.prisma.employeeRequest.findUnique({
      where: { id },
      include: {
        user: { select: { profile: { select: { fullName: true } } } },
        department: true,
      },
    });
    if (!request) throw notFound('EMPLOYEE_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu nhân viên');

    const isAccountDeletion = (request.type as string) === 'ACCOUNT_DELETION' || request.title.includes('[ACCOUNT_DELETION]');
    if (isAccountDeletion) {
      if (!actor.roles.includes('ADMIN')) {
        throw forbidden('ADMIN_ONLY_APPROVAL', 'Chỉ Quản trị viên (ADMIN) mới có quyền duyệt đơn xóa tài khoản.');
      }
      await this.scope.assertUserInScope(actor, request.userId);
    }

    if (request.status !== EmployeeRequestStatus.PENDING) {
      throw badRequest('EMPLOYEE_REQUEST_NOT_PENDING', 'Yêu cầu không còn ở trạng thái chờ xử lý');
    }

    const currentMeta = (typeof request.attachmentMetadata === 'object' && request.attachmentMetadata !== null)
      ? { ...(request.attachmentMetadata as Record<string, any>) }
      : {};
    const isWorkAdvance = this.isWorkAdvanceRecord(request.type, currentMeta);
    const isFinancial = this.isFinancialRecord(request.type, currentMeta);
    const currentStage = currentMeta.stage || 'PENDING';
    const amount = Number(request.amount || 0);

    const isAccountant = await this.isAccountantActor(actor);
    const isHr = await this.isHrActor(actor);
    const isRegionAdmin = this.scope.isRegionAdmin(actor);
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !isRegionAdmin) || this.scope.isGlobalAdmin(actor);
    const targetDeptId = request.departmentId || (await this.scope.getPrimaryDepartmentId(request.userId).catch(() => null));
    const canDeptAccess = targetDeptId ? await this.scope.canAccessDepartmentAsync(actor, targetDeptId) : false;

    const actorProfile = await this.prisma.employeeProfile.findUnique({
      where: { userId: actor.userId },
      include: {
        bankAccounts: {
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }],
          take: 1,
        },
      },
    });
    const primaryBank = actorProfile?.bankAccounts?.[0];
    const actorName = actorProfile?.fullName || (actor.roles.includes('ADMIN') ? (isRegionAdmin ? 'Admin miền' : 'Ban Giám Đốc') : isHr ? 'Trưởng phòng HR' : isAccountant ? 'Kế toán' : 'Trưởng bộ phận');
    const existingSteps = Array.isArray(currentMeta.approvalSteps) ? currentMeta.approvalSteps : [];

    // --- STANDARD / NON-FINANCIAL REQUEST APPROVAL ---
    if (!isFinancial) {
      if (request.type === EmployeeRequestType.OVERTIME || (request.type as string) === 'OVERTIME') {
        await this.assertCanDecideOvertimeRequest(
          actor,
          request,
          targetDeptId,
          canDeptAccess,
          isHr,
          isGlobalAdmin,
          isRegionAdmin,
          'phê duyệt',
        );
      } else if (!isAccountDeletion) {
        if (!isGlobalAdmin && !isHr && !canDeptAccess) {
          throw forbidden('FORBIDDEN_DEPARTMENT_SCOPE', 'Bạn không có quyền duyệt yêu cầu của phòng ban này');
        }
      }

      return this.prisma.$transaction(async (tx) => {
        const updated = await tx.employeeRequest.update({
          where: { id },
          data: { status: EmployeeRequestStatus.APPROVED, decidedByUserId: actor.userId, decidedAt: new Date() },
        });

        if (request.type === EmployeeRequestType.ATTENDANCE_ADJUSTMENT) {
          const meta: any = request.attachmentMetadata;
          let targetRecordId = meta?.attendanceRecordId || request.referenceId;
          const reqCheckIn = meta?.requestedCheckInAt ? new Date(meta.requestedCheckInAt) : null;
          const reqCheckOut = meta?.requestedCheckOutAt ? new Date(meta.requestedCheckOutAt) : null;
          const expType = String(meta?.explanationType || '');
          const isForgotCheckInOnly = Boolean(reqCheckIn && !reqCheckOut && (expType === 'Quên Check-in' || !expType));

          if (!targetRecordId) {
            const rawDate = meta?.fromDate || meta?.requestedCheckOutAt || meta?.requestedCheckInAt;
            if (rawDate) {
              const startDay = moment.tz(rawDate, 'Asia/Ho_Chi_Minh').startOf('day').toDate();
              const endDay = moment.tz(rawDate, 'Asia/Ho_Chi_Minh').endOf('day').toDate();
              const foundRecord = await tx.attendanceRecord.findFirst({
                where: {
                  userId: request.userId,
                  workDate: { gte: startDay, lte: endDay },
                },
                orderBy: { createdAt: 'desc' },
              });
              if (foundRecord) {
                targetRecordId = foundRecord.id;
              }
            }
          }

          if (targetRecordId) {
            const existingRec = await tx.attendanceRecord.findUnique({ where: { id: targetRecordId } });
            if (existingRec) {
              let cleanNotes = existingRec.notes || null;
              if (cleanNotes && (cleanNotes.toLowerCase().includes('quên check-out') || cleanNotes.toLowerCase().includes('đóng ca'))) {
                cleanNotes = null;
              }

              // Nếu sáng quên check-in, chiều về bấm nhầm thành check-in (không có checkOutAt) rồi làm đơn "Quên Check-in":
              // Tự động chuyển giờ bấm chiều cũ (>= 2 tiếng sau giờ vào xin bổ sung) thành giờ Check-out.
              const MIN_TAP_AS_CHECKOUT_GAP_MS = 2 * 60 * 60 * 1000;
              const recordedTapAt = existingRec.checkInAt;
              const shouldMoveTapToCheckOut = Boolean(
                isForgotCheckInOnly &&
                reqCheckIn &&
                !existingRec.checkOutAt &&
                recordedTapAt &&
                recordedTapAt.getTime() - reqCheckIn.getTime() >= MIN_TAP_AS_CHECKOUT_GAP_MS
              );

              const willHaveCheckOut = Boolean(reqCheckOut || existingRec.checkOutAt || shouldMoveTapToCheckOut);
              await tx.attendanceRecord.update({
                where: { id: targetRecordId },
                data: {
                  ...(reqCheckIn ? {
                    checkInAt: reqCheckIn,
                    lateMinutes: 0,
                    latePenaltyLevel: null,
                    latePenaltyAmount: null,
                    latePenaltyWorkDays: null,
                    isUnplannedOt: false,
                  } : {}),
                  ...(reqCheckOut ? { checkOutAt: reqCheckOut } : {}),
                  ...(shouldMoveTapToCheckOut ? {
                    checkOutAt: recordedTapAt,
                    checkOutPhotoFileId: existingRec.checkOutPhotoFileId ?? existingRec.photoFileId,
                    checkOutLatitude: existingRec.checkOutLatitude ?? existingRec.checkInLatitude,
                    checkOutLongitude: existingRec.checkOutLongitude ?? existingRec.checkInLongitude,
                    checkOutIp: existingRec.checkOutIp ?? existingRec.checkInIp,
                  } : {}),
                  notes: cleanNotes,
                  status: willHaveCheckOut ? 'ADJUSTED' : 'CHECKED_IN',
                },
              }).catch(() => null);
            }
          }
        }

        if (request.type === EmployeeRequestType.BUSINESS_TRIP) {
          const meta: any = request.attachmentMetadata || {};
          const fromDateStr = meta.fromDate
            ? moment.tz(meta.fromDate, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD')
            : null;
          const toDateStr = meta.toDate
            ? moment.tz(meta.toDate, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD')
            : fromDateStr;
          const location = meta.location || '';
          const startTime = meta.startTime || '08:00';
          const endTime = meta.endTime || '17:30';

          if (fromDateStr) {
            const start = moment.tz(fromDateStr, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh');
            const end = moment.tz(toDateStr || fromDateStr, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh');
            const curr = moment(start);

            while (curr.isSameOrBefore(end, 'day')) {
              const workDateStr = curr.format('YYYY-MM-DD');
              const workDate = this.businessTime.startOfBusinessDate(workDateStr);

              let sh = 8;
              let sm = 0;
              if (startTime && typeof startTime === 'string' && startTime.includes(':')) {
                const parts = startTime.split(':');
                const parsedH = parseInt(parts[0], 10);
                const parsedM = parseInt(parts[1], 10);
                sh = isNaN(parsedH) ? 8 : parsedH;
                sm = isNaN(parsedM) ? 0 : parsedM;
              }
              let eh = 17;
              let em = 30;
              if (endTime && typeof endTime === 'string' && endTime.includes(':')) {
                const parts = endTime.split(':');
                const parsedH = parseInt(parts[0], 10);
                const parsedM = parseInt(parts[1], 10);
                eh = isNaN(parsedH) ? 17 : parsedH;
                em = isNaN(parsedM) ? 30 : parsedM;
              }

              const checkInAt = moment.tz(`${workDateStr} ${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}:00`, 'YYYY-MM-DD HH:mm:ss', 'Asia/Ho_Chi_Minh').toDate();
              let checkOutAt: Date;
              if (eh === 0 && em === 0) {
                checkOutAt = moment.tz(workDateStr, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh').add(1, 'day').hour(0).minute(0).second(0).toDate();
              } else {
                checkOutAt = moment.tz(`${workDateStr} ${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}:00`, 'YYYY-MM-DD HH:mm:ss', 'Asia/Ho_Chi_Minh').toDate();
              }

              const existing = await tx.attendanceRecord.findFirst({
                where: {
                  userId: request.userId,
                  workDate,
                },
              });

              const noteText = `Đi công tác${location ? `: ${location}` : ''}`;

              if (existing) {
                await tx.attendanceRecord.update({
                  where: { id: existing.id },
                  data: {
                    checkInAt,
                    checkOutAt,
                    latePenaltyWorkDays: 1,
                    latePenaltyAmount: 0,
                    lateMinutes: 0,
                    status: 'ADJUSTED',
                    notes: existing.notes ? (existing.notes.includes('Đi công tác') ? existing.notes : `${existing.notes} | ${noteText}`) : noteText,
                  },
                });
              } else {
                const deptId = request.departmentId || (await this.scope.getPrimaryDepartmentId(request.userId));
                if (deptId) {
                  await tx.attendanceRecord.create({
                    data: {
                      userId: request.userId,
                      departmentId: deptId,
                      workDate,
                      checkInAt,
                      checkOutAt,
                      status: 'ADJUSTED',
                      latePenaltyWorkDays: 1,
                      latePenaltyAmount: 0,
                      lateMinutes: 0,
                      notes: noteText,
                      isUnplannedOt: false,
                    },
                  });
                }
              }

              curr.add(1, 'day');
            }
          }
        }

        const isCompensatory = (request.type as string) === 'COMPENSATORY_WORK' ||
          request.title.includes('[LÀM BÙ]') ||
          (request.attachmentMetadata as any)?.requestType === 'COMPENSATORY_WORK';

        if (isCompensatory) {
          const meta: any = request.attachmentMetadata || {};
          const compShifts: Array<{ date: string; shiftId: string; shiftName?: string; rate?: number }> =
            Array.isArray(meta.compensationShifts) && meta.compensationShifts.length > 0
              ? meta.compensationShifts
              : (meta.compensatoryDate && meta.compensatoryShiftId
                ? [{ date: meta.compensatoryDate, shiftId: meta.compensatoryShiftId, shiftName: meta.compensatoryShiftName }]
                : []);

          const deptId = request.departmentId || (await this.scope.getPrimaryDepartmentId(request.userId));
          const targetDateStr = meta.targetLeaveDate
            ? moment.tz(meta.targetLeaveDate, 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')
            : '';

          for (const s of compShifts) {
            if (!s.date || !s.shiftId || !deptId) continue;
            const compDateStr = moment.tz(s.date, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD');
            const workDate = this.businessTime.startOfBusinessDate(compDateStr);

            const existingAssignment = await tx.shiftAssignment.findFirst({
              where: { userId: request.userId, workDate },
            });

            let assignedId = existingAssignment?.id;
            if (existingAssignment) {
              await tx.shiftAssignment.update({
                where: { id: existingAssignment.id },
                data: {
                  shiftId: s.shiftId,
                  assignedByUserId: actor.userId,
                },
              });
            } else {
              const newAssignment = await tx.shiftAssignment.create({
                data: {
                  userId: request.userId,
                  departmentId: deptId,
                  shiftId: s.shiftId,
                  workDate,
                  assignedByUserId: actor.userId,
                },
              });
              assignedId = newAssignment.id;
            }

            // Hồi tố: nếu nhân viên đã check-in ngày hôm đó rồi (trường hợp làm bù trước, duyệt sau)
            // thì cập nhật lại bản ghi chấm công gắn với ca vừa cấp, hủy cờ isUnplannedOt
            if (assignedId) {
              await tx.attendanceRecord.updateMany({
                where: {
                  userId: request.userId,
                  workDate,
                },
                data: {
                  shiftAssignmentId: assignedId,
                  isUnplannedOt: false,
                },
              });
            }
          }
        }

        const isOvertime = request.type === EmployeeRequestType.OVERTIME || (request.type as string) === 'OVERTIME';
        if (isOvertime) {
          const meta: any = request.attachmentMetadata || {};
          const workDateRaw = meta.fromDate || meta.workDate || meta.rawOtDate || (meta.startTime ? moment.tz(meta.startTime, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD') : null) || request.createdAt;
          const deptId = request.departmentId || (await this.scope.getPrimaryDepartmentId(request.userId));

          const isLiveOt = Boolean(meta.isLiveOt || meta.otReportId || (request.title || '').toLowerCase().includes('live'));
          if (!isLiveOt && deptId && workDateRaw && meta.startTime && meta.endTime) {
            const dateStr = moment.tz(workDateRaw, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD');
            const workDate = this.businessTime.startOfBusinessDate(dateStr);
            const startAt = new Date(meta.startTime);
            const endAt = new Date(meta.endTime);

            const existingOt = await tx.overtimeRequest.findFirst({
              where: {
                userId: request.userId,
                workDate,
                startAt,
                endAt,
              },
            });

            if (!existingOt) {
              await tx.overtimeRequest.create({
                data: {
                  userId: request.userId,
                  departmentId: deptId,
                  workDate,
                  startAt,
                  endAt,
                  reason: request.content || request.title,
                  status: 'APPROVED',
                  decidedByUserId: actor.userId,
                  decidedAt: new Date(),
                },
              });
            } else if (existingOt.status !== 'APPROVED') {
              await tx.overtimeRequest.update({
                where: { id: existingOt.id },
                data: {
                  status: 'APPROVED',
                  decidedByUserId: actor.userId,
                  decidedAt: new Date(),
                },
              });
            }
          }

          if (meta.otReportId) {
            await tx.otReport.updateMany({
              where: { id: meta.otReportId, status: 'PENDING' },
              data: {
                status: 'APPROVED',
                approvedPercent: meta.proposedPercent || 100,
                decidedByUserId: actor.userId,
                decidedAt: new Date(),
              },
            });
          }
        }

        if (isAccountDeletion) {
          const scheduledDate = new Date();
          scheduledDate.setDate(scheduledDate.getDate() + 30);
          await tx.user.update({
            where: { id: request.userId },
            data: {
              accountStatus: AccountStatus.SUSPENDED,
              deletionScheduledAt: scheduledDate,
              isActive: false,
            } as any,
          });

          const actorProfile = await tx.employeeProfile.findUnique({ where: { userId: actor.userId } });
          const actorName = actorProfile?.fullName || 'Quản trị viên';
          const targetUser = await tx.user.findUnique({ where: { id: request.userId }, include: { profile: true } });

          await this.notifications.notifyAccountantsOnHrEvent(tx, {
            eventType: 'DELETED_EMPLOYEE',
            employeeName: targetUser?.profile?.fullName || targetUser?.userCode || 'Nhân sự',
            userCode: targetUser?.userCode || '',
            departmentName: request.department?.name,
            reason: 'Duyệt đơn xin xóa tài khoản (đặt lịch xóa sau 30 ngày)',
            performedByName: actorName,
          });
        } else if (request.title.toLowerCase().includes('nghỉ việc') || request.title.toLowerCase().includes('thôi việc')) {
          const actorProfile = await tx.employeeProfile.findUnique({ where: { userId: actor.userId } });
          const actorName = actorProfile?.fullName || 'Quản lý';
          const targetUser = await tx.user.findUnique({ where: { id: request.userId }, include: { profile: true } });

          await this.notifications.notifyAccountantsOnHrEvent(tx, {
            eventType: 'RESIGNED_EMPLOYEE',
            employeeName: targetUser?.profile?.fullName || targetUser?.userCode || 'Nhân sự',
            userCode: targetUser?.userCode || '',
            departmentName: request.department?.name,
            reason: `Duyệt đơn: ${request.title}`,
            performedByName: actorName,
          });
        }

        const notif = await this.notifications.createForUsers(tx, [request.userId], {
          type: NotificationType.SYSTEM,
          title: getRequestApproveTitle(request.type, request.title),
          body: `Yêu cầu "${request.title}" của bạn đã được duyệt.`,
          metadata: { requestId: id },
        });
        if (notif) this.notifications.emitCreated(notif);

        return updated;
      });
    }

    // --- MULTI-TIER FINANCIAL & PURCHASE WORKFLOW (ADVANCE / EXPENSE / PURCHASE) ---
    return this.prisma.$transaction(async (tx) => {
      const isPurchase = request.type === EmployeeRequestType.PURCHASE;
      const hasVat = Boolean(currentMeta.hasVat);
      const NON_VAT_ADMIN_THRESHOLD = 2000000; // 2.000.000 VNĐ

      // 1. Leader Approval stage (hoặc Admin Miền Nam duyệt bước 1 cho đơn Tạm ứng Miền Nam)
      if (currentStage === 'PENDING_LEADER') {
        if (currentMeta.adminOnlyFirst) {
          const canRegionAdminApprove = isRegionAdmin && canDeptAccess;
          if (!isGlobalAdmin && !canRegionAdminApprove) {
            throw forbidden(
              'ADMIN_ONLY_APPROVAL',
              'Đơn tạm ứng lương của phòng ban khu vực Miền Nam thuộc thẩm quyền phê duyệt của Admin Miền Nam hoặc Ban Giám Đốc.',
            );
          }
        } else {
          const isLeader = request.department?.leaderUserId === actor.userId;
          if (!isLeader && !isGlobalAdmin && !canDeptAccess) {
            throw forbidden('FORBIDDEN', 'Chỉ Trưởng bộ phận hoặc Quản trị viên quản lý phòng ban mới có quyền duyệt bước này.');
          }
        }

        const isExpense = request.type === EmployeeRequestType.EXPENSE;
        const nextStage = (isPurchase || isExpense) ? 'PENDING_HR' : 'PENDING_ACCOUNTANT';
        const defaultNote = isPurchase
          ? 'Leader đã duyệt nhu cầu mua sắm, chuyển HR tìm báo giá & xác nhận'
          : isExpense
            ? 'Leader đã duyệt đơn thanh toán, chuyển HR đối chứng hồ sơ'
            : currentMeta.adminOnlyFirst
              ? 'Admin Miền đã duyệt tạm ứng - Chuyển Kế toán giải ngân'
              : 'Leader đã duyệt - Chuyển Kế toán xem xét xử lý';

        const newStep = {
          stage: 'PENDING_LEADER',
          action: 'APPROVED',
          actorId: actor.userId,
          actorName,
          note: payload?.note || defaultNote,
          at: new Date().toISOString(),
        };

        const updatedMeta = {
          ...currentMeta,
          stage: nextStage,
          approvalSteps: [...existingSteps, newStep],
        };

        const updated = await tx.employeeRequest.update({
          where: { id },
          data: {
            attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
          },
        });

        if (isPurchase) {
          // Thông báo đến toàn bộ HR
          const hrUserIds = await this.findHrUserIds(tx);
          if (hrUserIds.length > 0) {
            const notif = await this.notifications.createForUsers(tx, hrUserIds, {
              type: NotificationType.SYSTEM,
              title: 'Đề xuất mua sắm cần HR xử lý báo giá',
              body: `Leader đã duyệt đề xuất "${request.title}" của ${request.user?.profile?.fullName || 'nhân viên'}. Chuyển HR tìm báo giá và cung cấp STK nhận tiền mua sắm.`,
              metadata: { requestId: id },
            });
            this.notifications.emitCreated(notif);
          }
        } else if (isExpense) {
          // Thông báo đến toàn bộ HR đối chứng
          const hrUserIds = await this.findHrUserIds(tx);
          if (hrUserIds.length > 0) {
            const notif = await this.notifications.createForUsers(tx, hrUserIds, {
              type: NotificationType.SYSTEM,
              title: 'Đơn thanh toán cần HR đối chứng',
              body: `Leader đã duyệt đơn thanh toán "${request.title}" của ${request.user?.profile?.fullName || 'nhân viên'}. Chuyển HR đối chứng hóa đơn trước khi lên Kế toán.`,
              metadata: { requestId: id },
            });
            this.notifications.emitCreated(notif);
          }
        } else {
          const isAdvance = request.type === EmployeeRequestType.ADVANCE;
          // Thông báo đến toàn bộ Kế toán
          const accountantUserIds = await this.findAccountantUserIds(tx);
          if (accountantUserIds.length > 0) {
            const approverRoleLabel = currentMeta.adminOnlyFirst ? 'Admin Miền' : 'Leader';
            const notif = await this.notifications.createForUsers(tx, accountantUserIds, {
              type: NotificationType.SYSTEM,
              title: 'Đơn tạm ứng chuyển Kế toán',
              body: `${approverRoleLabel} đã duyệt đơn "${request.title}". Chuyển Kế toán xem xét giải ngân.`,
              metadata: { requestId: id },
            });
            this.notifications.emitCreated(notif);
          }
        }

        return updated;
      }

      // 2. Backward compatibility & Purchase/Expense HR Review: PENDING_HR
      if (currentStage === 'PENDING_HR') {
        if (!isHr && !actor.roles.includes('ADMIN')) {
          throw forbidden('FORBIDDEN', 'Chỉ Leader HR hoặc Quản trị viên mới có quyền đối chứng và duyệt bước này.');
        }

        if (isPurchase) {
          const newAmount = (payload?.adjustedAmount && Number(payload.adjustedAmount) > 0)
            ? Number(payload.adjustedAmount)
            : (payload?.amount && Number(payload.amount) > 0 ? Number(payload.amount) : amount);

          if (!newAmount || newAmount <= 0) {
            throw badRequest('QUOTE_AMOUNT_REQUIRED', 'Bắt buộc phải nhập số tiền báo giá hợp lệ (> 0 VNĐ) để đề xuất mua hàng.');
          }

          const quoteList = (payload?.quoteUrls && Array.isArray(payload.quoteUrls) && payload.quoteUrls.length > 0)
            ? payload.quoteUrls
            : (payload?.images && Array.isArray(payload.images) && payload.images.length > 0)
              ? payload.images
              : (payload?.disbursementProofUrl ? [payload.disbursementProofUrl] : undefined);

          if (!quoteList || !Array.isArray(quoteList) || quoteList.length === 0) {
            throw badRequest('QUOTE_IMAGE_REQUIRED', 'Bắt buộc phải tải lên ít nhất 1 hình ảnh bảng báo giá / hóa đơn chào giá.');
          }

          const quoteNote = payload?.note?.trim() || '';
          if (!quoteNote || quoteNote.length < 3) {
            throw badRequest('QUOTE_NOTE_REQUIRED', 'Bắt buộc phải nhập ghi chú báo giá / nơi mua hàng (tối thiểu 3 ký tự).');
          }

          const bankAccount = payload?.bankAccount?.trim() || primaryBank?.accountNumber?.trim();
          const bankName = payload?.bankName?.trim() || primaryBank?.bankName?.trim();
          const accountHolder = payload?.accountHolder?.trim() || primaryBank?.accountName?.trim() || actorProfile?.fullName?.trim();

          if (!bankAccount || !bankName) {
            throw badRequest('HR_BANK_INFO_REQUIRED', 'Vui lòng cung cấp Số tài khoản và Tên ngân hàng của HR để Kế toán chuyển tiền mua hàng.');
          }

          const hrBank = {
            bankAccount,
            bankName,
            accountHolder: accountHolder || 'HR Phụ trách mua sắm',
          };

          const isPurchaseHasVat = Boolean(payload?.hasVat ?? currentMeta.hasVat);
          // Điều kiện tài chính: < 2tr ko VAT hoặc có VAT -> PENDING_ACCOUNTANT; > 2tr ko VAT -> PENDING_ADMIN
          const nextStage = (isPurchaseHasVat || newAmount <= NON_VAT_ADMIN_THRESHOLD) ? 'PENDING_ACCOUNTANT' : 'PENDING_ADMIN';
          const newStep = {
            stage: 'PENDING_HR',
            action: 'APPROVED',
            actorId: actor.userId,
            actorName,
            note: quoteNote,
            hrBank,
            adjustedAmount: newAmount,
            quoteUrls: quoteList,
            hasVat: isPurchaseHasVat,
            at: new Date().toISOString(),
          };

          const updatedMeta = {
            ...currentMeta,
            hrBank,
            hasVat: isPurchaseHasVat,
            stage: nextStage,
            hrApprovedAt: new Date().toISOString(),
            hrApprovedBy: actor.userId,
            quoteUrls: quoteList,
            images: quoteList,
            approvalSteps: [...existingSteps, newStep],
          };

          const updated = await tx.employeeRequest.update({
            where: { id },
            data: {
              amount: newAmount,
              attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
            },
          });

          if (nextStage === 'PENDING_ADMIN') {
            const adminUserIds = await this.findRelevantAdminUserIds(request.departmentId, tx);
            if (adminUserIds.length > 0) {
              const notif = await this.notifications.createForUsers(tx, adminUserIds, {
                type: NotificationType.SYSTEM,
                title: 'Đề xuất mua sắm không VAT trên 2 triệu chờ duyệt',
                body: `HR đã cập nhật báo giá cho đề xuất "${request.title}" (${newAmount.toLocaleString('vi-VN')} VNĐ - Không VAT). Đang chờ Ban Giám Đốc phê duyệt.`,
                metadata: { requestId: id },
              });
              this.notifications.emitCreated(notif);
            }
          } else {
            const accountantUserIds = await this.findAccountantUserIds(tx);
            if (accountantUserIds.length > 0) {
              const notif = await this.notifications.createForUsers(tx, accountantUserIds, {
                type: NotificationType.SYSTEM,
                title: 'Đề xuất mua sắm chờ Kế toán chuyển tiền',
                body: `HR đã duyệt đề xuất "${request.title}" (${newAmount.toLocaleString('vi-VN')} VNĐ) và cung cấp báo giá + STK nhận tiền. Chuyển Kế toán giải ngân.`,
                metadata: { requestId: id },
              });
              this.notifications.emitCreated(notif);
            }
          }

          return updated;
        }

        // Giấy đề nghị tạm ứng chi phí (Mẫu 01): Leader HR chỉ cần duyệt -> chuyển thẳng Leader Kế toán
        if (isWorkAdvance) {
          const newStep = {
            stage: 'PENDING_HR',
            action: 'HR_APPROVED',
            actorId: actor.userId,
            actorName,
            note: payload?.note || 'Leader HR đã duyệt đề nghị tạm ứng chi phí, chuyển Leader Kế toán',
            at: new Date().toISOString(),
          };

          const updatedMeta = {
            ...currentMeta,
            stage: 'PENDING_ACCOUNTANT',
            hrFirmApprovedAt: new Date().toISOString(),
            hrFirmApprovedBy: actor.userId,
            approvalSteps: [...existingSteps, newStep],
          };

          const updated = await tx.employeeRequest.update({
            where: { id },
            data: { attachmentMetadata: updatedMeta as Prisma.InputJsonValue },
          });

          const accountantUserIds = await this.findAccountantUserIds(tx);
          if (accountantUserIds.length > 0) {
            const notif = await this.notifications.createForUsers(tx, accountantUserIds, {
              type: NotificationType.SYSTEM,
              title: 'Đề nghị tạm ứng chi phí chờ Leader Kế toán duyệt',
              body: `Leader HR đã duyệt phiếu "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ). Chuyển Leader Kế toán duyệt & giải ngân.`,
              metadata: { requestId: id },
            });
            this.notifications.emitCreated(notif);
          }

          // Thông báo cho Leader phòng ban biết phiếu đã được HR duyệt lần 1
          const proposerNotif = await this.notifications.createForUsers(tx, [request.userId], {
            type: NotificationType.SYSTEM,
            title: 'Đề nghị tạm ứng chi phí đã được HR duyệt lần 1',
            body: `Phiếu "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ) của bạn đã được Leader HR duyệt lần 1 và chuyển sang Leader Kế toán.`,
            metadata: { requestId: id },
          });
          this.notifications.emitCreated(proposerNotif);

          return updated;
        }

        // Đơn Thanh toán (EXPENSE) hoặc Non-Purchase:
        // Điều kiện tài chính: < 2tr ko VAT hoặc có VAT -> PENDING_ACCOUNTANT; > 2tr ko VAT -> PENDING_ADMIN
        const nextStage = (hasVat || amount <= NON_VAT_ADMIN_THRESHOLD) ? 'PENDING_ACCOUNTANT' : 'PENDING_ADMIN';
        const action = 'APPROVED';

        const newStep = {
          stage: 'PENDING_HR',
          action,
          actorId: actor.userId,
          actorName,
          note: payload?.note || 'HR đã đối chứng hồ sơ hợp lệ (HR Firm)',
          at: new Date().toISOString(),
        };

        const updatedMeta = {
          ...currentMeta,
          stage: nextStage,
          hrFirmApprovedAt: new Date().toISOString(),
          hrFirmApprovedBy: actor.userId,
          approvalSteps: [...existingSteps, newStep],
        };

        const updated = await tx.employeeRequest.update({
          where: { id },
          data: { attachmentMetadata: updatedMeta as Prisma.InputJsonValue },
        });

        if (nextStage === 'PENDING_ADMIN') {
          const adminUserIds = await this.findRelevantAdminUserIds(request.departmentId, tx);
          if (adminUserIds.length > 0) {
            const notif = await this.notifications.createForUsers(tx, adminUserIds, {
              type: NotificationType.SYSTEM,
              title: 'Đơn thanh toán không VAT trên 2 triệu cần Ban Giám Đốc duyệt',
              body: `HR đã đối chứng đơn "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ - Không VAT). Chuyển Ban Giám Đốc phê duyệt.`,
              metadata: { requestId: id },
            });
            this.notifications.emitCreated(notif);
          }
        } else {
          const accountantUserIds = await this.findAccountantUserIds(tx);
          if (accountantUserIds.length > 0) {
            const notif = await this.notifications.createForUsers(tx, accountantUserIds, {
              type: NotificationType.SYSTEM,
              title: 'Đơn thanh toán chờ Kế toán chi tiền',
              body: `HR đã đối chứng đơn "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ). Chuyển Kế toán thanh toán.`,
              metadata: { requestId: id },
            });
            this.notifications.emitCreated(notif);
          }
        }

        return updated;
      }

      // 3. Admin Approval stage (PENDING_ADMIN)
      if (currentStage === 'PENDING_ADMIN') {
        if (!isGlobalAdmin && !canDeptAccess) {
          throw forbidden('FORBIDDEN', 'Chỉ Ban Giám Đốc hoặc Quản trị viên quản lý đơn từ thuộc miền của mình mới có quyền phê duyệt.');
        }

        if (isPurchase) {
          const nextStage = 'PENDING_HR_PURCHASE';
          const newStep = {
            stage: 'PENDING_ADMIN',
            action: 'DISBURSED_TO_HR',
            actorId: actor.userId,
            actorName: actorName || 'Ban Giám Đốc',
            note: payload?.note || 'Ban Giám Đốc đã duyệt và giải ngân tiền mua hàng cho HR',
            bankRefCode: payload?.bankRefCode,
            disbursementProofUrl: payload?.disbursementProofUrl,
            at: new Date().toISOString(),
          };

          const updatedMeta = {
            ...currentMeta,
            stage: nextStage,
            purchaseApproved: true,
            bankRefCode: payload?.bankRefCode || currentMeta.bankRefCode,
            disbursementProofUrl: payload?.disbursementProofUrl || currentMeta.disbursementProofUrl,
            adminApprovedAt: new Date().toISOString(),
            approvalSteps: [...existingSteps, newStep],
          };

          const updated = await tx.employeeRequest.update({
            where: { id },
            data: {
              attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
            },
          });

          // Thông báo cho HR tiến hành mua sắm
          const hrUserIds = await this.findHrUserIds(tx);
          if (hrUserIds.length > 0) {
            const notif = await this.notifications.createForUsers(tx, hrUserIds, {
              type: NotificationType.SYSTEM,
              title: 'Ban Giám Đốc đã duyệt mua sắm',
              body: `Ban Giám Đốc đã duyệt đơn "${request.title}". Tiền đã chuyển vào tài khoản HR. Mời HR tiến hành mua hàng.`,
              metadata: { requestId: id, disbursementProofUrl: payload?.disbursementProofUrl },
            });
            this.notifications.emitCreated(notif);
          }

          // Thông báo cho người tạo
          const notif = await this.notifications.createForUsers(tx, [request.userId], {
            type: NotificationType.SYSTEM,
            title: 'Đề xuất mua sắm đã được duyệt',
            body: `Đơn "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ) đã được Ban Giám Đốc duyệt cấp kinh phí. HR đang tiến hành mua hàng.`,
            metadata: { requestId: id },
          });
          this.notifications.emitCreated(notif);

          return updated;
        }

        const nextStage = 'DISBURSED';

        const newStep = {
          stage: 'PENDING_ADMIN',
          action: 'DISBURSED',
          actorId: actor.userId,
          actorName: actorName || 'Ban Giám Đốc',
          note: payload?.note || 'Ban Giám Đốc đã duyệt và hoàn tất giải ngân',
          bankRefCode: payload?.bankRefCode,
          disbursementProofUrl: payload?.disbursementProofUrl,
          at: new Date().toISOString(),
        };

        const updatedMeta = {
          ...currentMeta,
          stage: nextStage,
          bankRefCode: payload?.bankRefCode || currentMeta.bankRefCode,
          disbursementProofUrl: payload?.disbursementProofUrl || currentMeta.disbursementProofUrl,
          approvalSteps: [...existingSteps, newStep],
        };

        const updated = await tx.employeeRequest.update({
          where: { id },
          data: {
            status: EmployeeRequestStatus.APPROVED,
            decidedByUserId: actor.userId,
            decidedAt: new Date(),
            attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
          },
        });

        const isAdvance = request.type === EmployeeRequestType.ADVANCE;
        // Thông báo cho người tạo là đã giải ngân thành công
        const notif = await this.notifications.createForUsers(tx, [request.userId], {
          type: NotificationType.SYSTEM,
          title: isAdvance ? 'Đã giải ngân tạm ứng thành công' : 'Đã thanh toán thành công',
          body: `Đơn "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ) đã được Ban Giám Đốc duyệt và giải ngân thành công.`,
          metadata: { requestId: id, disbursementProofUrl: payload?.disbursementProofUrl },
        });
        this.notifications.emitCreated(notif);

        return updated;
      }

      // 4. Kế toán duyệt (PENDING_ACCOUNTANT / PENDING_DISBURSEMENT)
      if (currentStage === 'PENDING_ACCOUNTANT' || currentStage === 'PENDING_DISBURSEMENT') {
        const isAccLead = await this.isAccountantLeadActor(actor);
        if (!isAccLead && !isGlobalAdmin) {
          throw forbidden('FORBIDDEN', 'Chỉ Kế toán trưởng (Trưởng phòng Kế toán) hoặc Ban Giám Đốc mới có quyền phê duyệt bước này.');
        }

        // Nếu là đơn MUA HÀNG (PURCHASE)
        if (isPurchase) {
          if (payload?.forwardToAdmin) {
            const newStep = {
              stage: currentStage,
              action: 'FORWARD_ADMIN',
              actorId: actor.userId,
              actorName: actorName || 'Kế toán trưởng',
              note: payload?.note || 'Kế toán đã duyệt đề xuất mua hàng, chuyển Ban Giám Đốc phê duyệt',
              at: new Date().toISOString(),
            };

            const updatedMeta = {
              ...currentMeta,
              stage: 'PENDING_ADMIN',
              approvalSteps: [...existingSteps, newStep],
            };

            const updated = await tx.employeeRequest.update({
              where: { id },
              data: { attachmentMetadata: updatedMeta as Prisma.InputJsonValue },
            });

            const adminUserIds = await this.findRelevantAdminUserIds(request.departmentId, tx);
            if (adminUserIds.length > 0) {
              const notif = await this.notifications.createForUsers(tx, adminUserIds, {
                type: NotificationType.SYSTEM,
                title: 'Đề xuất mua sắm cần Ban Giám Đốc duyệt',
                body: `Kế toán đã chuyển Ban Giám Đốc duyệt đơn mua sắm "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ).`,
                metadata: { requestId: id },
              });
              this.notifications.emitCreated(notif);
            }

            return updated;
          }

          // Ngược lại: Kế toán duyệt & Giải ngân tiền mua sắm cho HR
          const newStep = {
            stage: currentStage,
            action: 'DISBURSED_TO_HR',
            actorId: actor.userId,
            actorName: actorName || 'Kế toán trưởng',
            note: payload?.note || 'Kế toán trưởng đã duyệt và giải ngân tiền mua hàng vào tài khoản HR',
            bankRefCode: payload?.bankRefCode,
            disbursementProofUrl: payload?.disbursementProofUrl,
            at: new Date().toISOString(),
          };

          const updatedMeta = {
            ...currentMeta,
            stage: 'PENDING_HR_PURCHASE',
            purchaseApproved: true,
            bankRefCode: payload?.bankRefCode || currentMeta.bankRefCode,
            disbursementProofUrl: payload?.disbursementProofUrl || currentMeta.disbursementProofUrl,
            accountantDisbursedAt: new Date().toISOString(),
            approvalSteps: [...existingSteps, newStep],
          };

          const updated = await tx.employeeRequest.update({
            where: { id },
            data: {
              attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
            },
          });

          // Tìm danh sách nhân sự HR để thông báo
          const hrUserIds = await this.findHrUserIds(tx);
          if (hrUserIds.length > 0) {
            const notif = await this.notifications.createForUsers(tx, hrUserIds, {
              type: NotificationType.SYSTEM,
              title: 'Tiền mua sắm đã được giải ngân',
              body: `Kế toán đã chuyển tiền cho đề xuất "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ). Mời HR kiểm tra tài khoản và tiến hành mua hàng.`,
              metadata: { requestId: id, disbursementProofUrl: payload?.disbursementProofUrl },
            });
            this.notifications.emitCreated(notif);
          }

          // Thông báo cho người đề xuất
          const notif = await this.notifications.createForUsers(tx, [request.userId], {
            type: NotificationType.SYSTEM,
            title: 'Đề xuất mua sắm đã được cấp ngân sách',
            body: `Đơn "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ) đã được Kế toán duyệt cấp kinh phí. HR đang tiến hành mua hàng.`,
            metadata: { requestId: id },
          });
          this.notifications.emitCreated(notif);

          return updated;
        }

        // Nếu Kế toán chọn "Duyệt chờ thanh toán" -> Đẩy lên Ban Giám Đốc (cho ADVANCE / EXPENSE)
        if (!isWorkAdvance && payload?.forwardToAdmin) {
          const newStep = {
            stage: currentStage,
            action: 'FORWARD_ADMIN',
            actorId: actor.userId,
            actorName: actorName || 'Kế toán trưởng',
            note: payload?.note || 'Kế toán đã duyệt chờ thanh toán, chuyển Ban Giám Đốc phê duyệt',
            at: new Date().toISOString(),
          };

          const updatedMeta = {
            ...currentMeta,
            stage: 'PENDING_ADMIN',
            approvalSteps: [...existingSteps, newStep],
          };

          const updated = await tx.employeeRequest.update({
            where: { id },
            data: { attachmentMetadata: updatedMeta as Prisma.InputJsonValue },
          });

          const isAdvance = request.type === EmployeeRequestType.ADVANCE;
          const adminUserIds = await this.findRelevantAdminUserIds(request.departmentId, tx);
          if (adminUserIds.length > 0) {
            const notif = await this.notifications.createForUsers(tx, adminUserIds, {
              type: NotificationType.SYSTEM,
              title: isAdvance ? 'Đơn tạm ứng cần Ban Giám Đốc duyệt' : 'Đơn thanh toán cần Ban Giám Đốc duyệt',
              body: `Kế toán đã duyệt chờ ${isAdvance ? 'tạm ứng' : 'thanh toán'} đơn "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ). Chuyển Ban Giám Đốc duyệt.`,
              metadata: { requestId: id },
            });
            this.notifications.emitCreated(notif);
          }

          return updated;
        }

        // Ngược lại: Kế toán duyệt & Giải ngân (Upload bill) -> DISBURSED / APPROVED
        const newStep = {
          stage: currentStage,
          action: 'DISBURSED',
          actorId: actor.userId,
          actorName: actorName || 'Kế toán trưởng',
          note: payload?.note || 'Kế toán trưởng đã phê duyệt và thanh toán / giải ngân thành công',
          bankRefCode: payload?.bankRefCode,
          disbursementProofUrl: payload?.disbursementProofUrl,
          at: new Date().toISOString(),
        };

        const updatedMeta = {
          ...currentMeta,
          stage: 'DISBURSED',
          bankRefCode: payload?.bankRefCode || currentMeta.bankRefCode,
          disbursementProofUrl: payload?.disbursementProofUrl,
          approvalSteps: [...existingSteps, newStep],
        };

        const updated = await tx.employeeRequest.update({
          where: { id },
          data: {
            status: EmployeeRequestStatus.APPROVED,
            decidedByUserId: actor.userId,
            decidedAt: new Date(),
            attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
          },
        });

        const isAdvance = request.type === EmployeeRequestType.ADVANCE;
        // Notify the creator that money has been disbursed!
        const notif = await this.notifications.createForUsers(tx, [request.userId], {
          type: NotificationType.SYSTEM,
          title: isWorkAdvance
            ? 'Đã duyệt & giải ngân tạm ứng chi phí'
            : isAdvance
              ? 'Đã giải ngân tạm ứng thành công'
              : 'Đã thanh toán thành công',
          body: isWorkAdvance
            ? `Phiếu "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ) của bạn đã được Leader Kế toán duyệt và giải ngân thành công.`
            : `Đơn "${request.title}" (${amount.toLocaleString('vi-VN')} VNĐ) của bạn đã được Kế toán trưởng ${isAdvance ? 'giải ngân tạm ứng' : 'thanh toán'} thành công.`,
          metadata: { requestId: id, disbursementProofUrl: payload?.disbursementProofUrl },
        });
        this.notifications.emitCreated(notif);

        return updated;
      }

      throw badRequest('INVALID_STAGE', `Giai đoạn ${currentStage} không hợp lệ để duyệt`);
    });
  }

  async reject(id: string, actor: AuthenticatedUser, payload?: RejectEmployeeRequestDto) {
    if (!payload?.reason || !payload.reason.trim()) {
      throw badRequest('REJECTION_REASON_REQUIRED', 'Bắt buộc phải nhập lý do từ chối yêu cầu.');
    }

    const request = await this.prisma.employeeRequest.findUnique({
      where: { id },
      include: { department: true },
    });
    if (!request) throw notFound('EMPLOYEE_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu nhân viên');
    if (request.status !== EmployeeRequestStatus.PENDING) {
      throw badRequest('EMPLOYEE_REQUEST_NOT_PENDING', 'Yêu cầu không còn ở trạng thái chờ xử lý');
    }

    const isFinancial = this.isFinancialRecord(request.type, request.attachmentMetadata);
    const isAccountant = await this.isAccountantActor(actor);
    const isHr = await this.isHrActor(actor);
    const isRegionAdmin = this.scope.isRegionAdmin(actor);
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !isRegionAdmin) || this.scope.isGlobalAdmin(actor);
    const targetDeptId = request.departmentId || (await this.scope.getPrimaryDepartmentId(request.userId).catch(() => null));
    const canDeptAccess = targetDeptId ? await this.scope.canAccessDepartmentAsync(actor, targetDeptId) : false;
    const isAccountDeletion = (request.type as string) === 'ACCOUNT_DELETION' || request.title.includes('[ACCOUNT_DELETION]');

    if (!isFinancial) {
      if (request.type === EmployeeRequestType.OVERTIME || (request.type as string) === 'OVERTIME') {
        await this.assertCanDecideOvertimeRequest(
          actor,
          request,
          targetDeptId,
          canDeptAccess,
          isHr,
          isGlobalAdmin,
          isRegionAdmin,
          'từ chối',
        );
      } else if (!isAccountDeletion) {
        if (!isGlobalAdmin && !isHr && !canDeptAccess) {
          throw forbidden('FORBIDDEN_DEPARTMENT_SCOPE', 'Bạn không có quyền từ chối yêu cầu của phòng ban này');
        }
      }
    } else {
      const currentMeta = (typeof request.attachmentMetadata === 'object' && request.attachmentMetadata !== null)
        ? { ...(request.attachmentMetadata as Record<string, any>) }
        : {};
      const currentStage = currentMeta.stage || 'PENDING';

      if (currentStage === 'PENDING_LEADER' || currentStage === 'PENDING') {
        if (currentMeta.adminOnlyFirst) {
          const canRegionAdminReject = isRegionAdmin && canDeptAccess;
          if (!isGlobalAdmin && !canRegionAdminReject) {
            throw forbidden(
              'ADMIN_ONLY_APPROVAL',
              'Đơn tạm ứng lương của phòng ban khu vực Miền Nam thuộc thẩm quyền xử lý của Admin Miền Nam hoặc Ban Giám Đốc.',
            );
          }
        } else {
          const isLeader = request.department?.leaderUserId === actor.userId || canDeptAccess;
          if (!isLeader && !isGlobalAdmin) {
            throw forbidden('FORBIDDEN', 'Chỉ Trưởng bộ phận hoặc Quản trị viên quản lý mới có quyền từ chối bước này.');
          }
        }
      } else if (currentStage === 'PENDING_HR') {
        if (!isHr && !isGlobalAdmin && !canDeptAccess) {
          throw forbidden('FORBIDDEN', 'Chỉ HR hoặc Quản trị viên mới có quyền từ chối bước này.');
        }
      } else if (currentStage === 'PENDING_ADMIN') {
        if (!isGlobalAdmin && !canDeptAccess) {
          throw forbidden('FORBIDDEN', 'Chỉ Ban Giám Đốc hoặc Quản trị viên mới có quyền từ chối bước này.');
        }
      } else if (currentStage === 'PENDING_ACCOUNTANT' || currentStage === 'PENDING_DISBURSEMENT') {
        const isAccLead = await this.isAccountantLeadActor(actor);
        if (!isAccLead) {
          throw forbidden('FORBIDDEN', 'Chỉ Kế toán trưởng (Trưởng phòng Kế toán) hoặc Ban Giám Đốc mới có quyền từ chối bước này.');
        }
      } else if (currentStage === 'PENDING_HR_PURCHASE') {
        throw badRequest(
          'CANNOT_REJECT_DISBURSED_PURCHASE',
          'Đề xuất mua sắm này đã được Ban Giám Đốc/Kế toán giải ngân kinh phí cho HR mua hàng. Không thể từ chối đơn ở giai đoạn này.',
        );
      } else {
        throw badRequest('INVALID_STAGE', `Giai đoạn ${currentStage} không hỗ trợ từ chối.`);
      }
    }

    const currentMeta = (typeof request.attachmentMetadata === 'object' && request.attachmentMetadata !== null)
      ? { ...(request.attachmentMetadata as Record<string, any>) }
      : {};
    const currentStage = currentMeta.stage || 'PENDING';
    const existingSteps = Array.isArray(currentMeta.approvalSteps) ? currentMeta.approvalSteps : [];

    const actorProfile = await this.prisma.employeeProfile.findUnique({ where: { userId: actor.userId } });
    const actorName = actorProfile?.fullName || (actor.roles.includes('ADMIN') ? 'Ban Giám Đốc' : isHr ? 'Trưởng phòng HR' : isAccountant ? 'Kế toán' : 'Trưởng bộ phận');

    const isPurchase = request.type === EmployeeRequestType.PURCHASE;
    const isAccountantOrAdmin = currentStage === 'PENDING_ACCOUNTANT' || currentStage === 'PENDING_DISBURSEMENT' || currentStage === 'PENDING_ADMIN';

    // Đề xuất mua sắm khi Kế toán hoặc Ban Giám Đốc từ chối (mặc định trả về HR để điều chỉnh/báo giá lại trừ khi chọn permanentReject)
    if (isPurchase && isAccountantOrAdmin && !payload.permanentReject) {
      const newStep = {
        stage: currentStage,
        action: 'REJECTED_TO_HR',
        actorId: actor.userId,
        actorName,
        reason: payload.reason.trim(),
        at: new Date().toISOString(),
      };

      const updatedMeta = {
        ...currentMeta,
        stage: 'REJECTED_TO_HR',
        rejectReason: payload.reason.trim(),
        rejectedAt: new Date().toISOString(),
        rejectedBy: actor.userId,
        approvalSteps: [...existingSteps, newStep],
      };

      return this.prisma.$transaction(async (tx) => {
        const updated = await tx.employeeRequest.update({
          where: { id },
          data: {
            attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
          },
        });

        // Thông báo cho HR xem xét và điều chỉnh lại
        const hrUserIds = await this.findHrUserIds(tx);
        if (hrUserIds.length > 0) {
          const notif = await this.notifications.createForUsers(tx, hrUserIds, {
            type: NotificationType.SYSTEM,
            title: 'Đề xuất mua hàng bị trả về HR',
            body: `${actorName} đã từ chối duyệt đơn "${request.title}" và trả về HR điều chỉnh. Lý do: ${payload.reason.trim()}`,
            metadata: { requestId: id, reason: payload.reason.trim() },
          });
          this.notifications.emitCreated(notif);
        }

        // Thông báo cho người đề xuất
        const notif = await this.notifications.createForUsers(tx, [request.userId], {
          type: NotificationType.SYSTEM,
          title: 'Đề xuất mua sắm đang được HR xem xét lại',
          body: `Đơn "${request.title}" của bạn đang được Kế toán/BGĐ trả về HR để đối chứng hoặc điều chỉnh lại báo giá.`,
          metadata: { requestId: id },
        });
        this.notifications.emitCreated(notif);

        return updated;
      });
    }

    const newStep = {
      stage: currentStage,
      action: 'REJECTED',
      actorId: actor.userId,
      actorName,
      reason: payload.reason.trim(),
      at: new Date().toISOString(),
    };

    const updatedMeta = {
      ...currentMeta,
      stage: 'REJECTED',
      rejectReason: payload.reason.trim(),
      approvalSteps: [...existingSteps, newStep],
    };

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.employeeRequest.update({
        where: { id },
        data: {
          status: EmployeeRequestStatus.REJECTED,
          decidedByUserId: actor.userId,
          decidedAt: new Date(),
          attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
        },
      });

      const meta: any = request.attachmentMetadata || {};
      if (meta.otReportId) {
        await tx.otReport.updateMany({
          where: { id: meta.otReportId, status: 'PENDING' },
          data: {
            status: 'REJECTED',
            rejectionReason: payload.reason.trim() || 'Từ chối bởi Leader',
            decidedByUserId: actor.userId,
            decidedAt: new Date(),
          },
        });
      }

      const notif = await this.notifications.createForUsers(tx, [request.userId], {
        type: NotificationType.SYSTEM,
        title: getRequestRejectTitle(request.type, request.title),
        body: `Đơn "${request.title}" của bạn đã bị từ chối bởi ${actorName}. Lý do: ${payload.reason.trim()}`,
        metadata: { requestId: id, reason: payload.reason.trim() },
      });
      this.notifications.emitCreated(notif);

      return updated;
    });
  }

  async requestCancelCompensatory(id: string, actor: AuthenticatedUser, payload: RequestCancelCompensatoryDto) {
    if (!payload.reason || !payload.reason.trim()) {
      throw badRequest('REASON_REQUIRED', 'Vui lòng nhập lý do xin hủy ca làm bù.');
    }

    const request = await this.prisma.employeeRequest.findUnique({
      where: { id },
      include: {
        department: true,
        user: { select: { profile: { select: { fullName: true } } } },
      },
    });
    if (!request) throw notFound('REQUEST_NOT_FOUND', 'Yêu cầu không tồn tại');
    if (request.userId !== actor.userId) {
      throw forbidden('NOT_OWNER', 'Bạn chỉ có thể xin hủy đơn của chính mình.');
    }
    if (request.status !== EmployeeRequestStatus.APPROVED) {
      throw badRequest('INVALID_STATUS', 'Chỉ có thể xin hủy ca làm bù đối với đơn đã được phê duyệt.');
    }

    const isCompensatory = (request.type as string) === 'COMPENSATORY_WORK' ||
      request.title.includes('[LÀM BÙ]') ||
      (request.attachmentMetadata as any)?.requestType === 'COMPENSATORY_WORK';

    if (!isCompensatory) {
      throw badRequest('NOT_COMPENSATORY', 'Chức năng xin hủy này chỉ áp dụng cho đơn làm bù.');
    }

    const meta = (typeof request.attachmentMetadata === 'object' && request.attachmentMetadata !== null)
      ? { ...(request.attachmentMetadata as Record<string, any>) }
      : {};

    if (meta.cancellationRequested) {
      throw badRequest('ALREADY_REQUESTED', 'Yêu cầu hủy ca làm bù này đang chờ Leader xem xét.');
    }

    const compShifts: Array<{ date: string; shiftId?: string }> =
      Array.isArray(meta.compensationShifts) && meta.compensationShifts.length > 0
        ? meta.compensationShifts
        : (meta.compensatoryDate ? [{ date: meta.compensatoryDate, shiftId: meta.compensatoryShiftId }] : []);

    const compDates = compShifts.map((s) => moment.tz(s.date, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD')).filter(Boolean);

    if (compDates.length === 0) {
      throw badRequest('MISSING_COMPENSATORY_DATE', 'Không tìm thấy ngày làm bù trong đơn.');
    }

    const todayStr = moment().tz('Asia/Ho_Chi_Minh').format('YYYY-MM-DD');
    const allPast = compDates.every((d) => moment(d).isBefore(todayStr, 'day'));
    if (allPast) {
      throw badRequest('DATE_PASSED', 'Tất cả các ngày làm bù đã trôi qua, không thể xin hủy.');
    }

    for (const compDateStr of compDates) {
      const workDate = this.businessTime.startOfBusinessDate(compDateStr);
      const attendance = await this.prisma.attendanceRecord.findFirst({
        where: {
          userId: request.userId,
          workDate,
        },
      });
      if (attendance && attendance.checkInAt) {
        throw badRequest(
          'ALREADY_CHECKED_IN',
          `Bạn đã vào ca chấm công ngày làm bù (${moment.tz(compDateStr, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')}), không thể xin hủy đơn làm bù.`,
        );
      }
    }

    const updatedMeta = {
      ...meta,
      cancellationRequested: true,
      cancellationReason: payload.reason.trim(),
      cancellationRequestedAt: new Date().toISOString(),
      cancellationRejected: false,
    };

    const updated = await this.prisma.employeeRequest.update({
      where: { id },
      data: {
        attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
      },
    });

    const leaderId = request.department?.leaderUserId;
    const targetUserIds: string[] = [];
    if (leaderId && leaderId !== actor.userId) {
      targetUserIds.push(leaderId);
    } else {
      const adminUserIds = await this.findRelevantAdminUserIds(request.departmentId, this.prisma);
      targetUserIds.push(...adminUserIds.filter((uid) => uid !== actor.userId));
    }

    const compDatesDisplay = compDates.map((d) => moment.tz(d, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')).join(', ');

    if (targetUserIds.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        const notif = await this.notifications.createForUsers(tx as any, targetUserIds, {
          type: NotificationType.SYSTEM,
          title: 'Yêu cầu hủy ca làm bù',
          body: `${request.user?.profile?.fullName || 'Nhân viên'} xin hủy ca làm bù ngày ${compDatesDisplay}. Lý do: ${payload.reason.trim()}`,
          metadata: { requestId: id, isCompensatoryCancel: true },
        });
        if (notif) this.notifications.emitCreated(notif);
      });
    }

    return updated;
  }

  async approveCancelCompensatory(id: string, actor: AuthenticatedUser, payload?: DecideCancelCompensatoryDto) {
    const request = await this.prisma.employeeRequest.findUnique({
      where: { id },
      include: {
        department: true,
        user: { select: { profile: { select: { fullName: true } } } },
      },
    });
    if (!request) throw notFound('REQUEST_NOT_FOUND', 'Yêu cầu không tồn tại');

    const isGlobalAdmin = actor.roles.includes('ADMIN') || this.scope.isGlobalAdmin(actor);
    const isDeptLeader = request.department?.leaderUserId === actor.userId;
    const canDeptAccess = request.departmentId ? await this.scope.canAccessDepartmentAsync(actor, request.departmentId) : false;
    const isHr = await this.isHrActor(actor);

    if (!isGlobalAdmin && !isDeptLeader && !canDeptAccess && !isHr) {
      throw forbidden('FORBIDDEN', 'Bạn không có quyền phê duyệt hủy yêu cầu này.');
    }

    const meta = (typeof request.attachmentMetadata === 'object' && request.attachmentMetadata !== null)
      ? { ...(request.attachmentMetadata as Record<string, any>) }
      : {};

    if (!meta.cancellationRequested) {
      throw badRequest('NOT_REQUESTED', 'Yêu cầu này không có đề xuất xin hủy.');
    }

    const compShifts: Array<{ date: string; shiftId?: string }> =
      Array.isArray(meta.compensationShifts) && meta.compensationShifts.length > 0
        ? meta.compensationShifts
        : (meta.compensatoryDate ? [{ date: meta.compensatoryDate, shiftId: meta.compensatoryShiftId }] : []);

    const compDates = compShifts.map((s) => moment.tz(s.date, 'Asia/Ho_Chi_Minh').format('YYYY-MM-DD')).filter(Boolean);

    const actorProfile = await this.prisma.employeeProfile.findUnique({
      where: { userId: actor.userId },
      select: { fullName: true },
    });
    const actorName = actorProfile?.fullName || 'Leader';

    return this.prisma.$transaction(async (tx) => {
      for (const compDateStr of compDates) {
        const workDate = this.businessTime.startOfBusinessDate(compDateStr);
        const attendance = await tx.attendanceRecord.findFirst({
          where: { userId: request.userId, workDate },
        });
        if (attendance && attendance.checkInAt) {
          throw badRequest('ALREADY_CHECKED_IN', `Nhân viên đã chấm công ngày làm bù ${moment.tz(compDateStr, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')}, không thể duyệt hủy.`);
        }

        await tx.shiftAssignment.deleteMany({
          where: { userId: request.userId, workDate },
        });
      }

      const updatedMeta = {
        ...meta,
        cancellationRequested: false,
        cancellationApproved: true,
        cancellationApprovedBy: actor.userId,
        cancellationApprovedByName: actorName,
        cancellationApprovedAt: new Date().toISOString(),
        cancellationLeaderNote: payload?.note?.trim() || 'Leader đã đồng ý hủy ca làm bù',
      };

      const updated = await tx.employeeRequest.update({
        where: { id },
        data: {
          status: EmployeeRequestStatus.CANCELLED,
          decidedByUserId: actor.userId,
          decidedAt: new Date(),
          attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
        },
      });

      const notif = await this.notifications.createForUsers(tx as any, [request.userId], {
        type: NotificationType.SYSTEM,
        title: 'Đã duyệt hủy ca làm bù',
        body: `Leader ${actorName} đã đồng ý hủy ca làm bù${compDates.length > 0 ? ` ngày ${compDates.map((d) => moment.tz(d, 'YYYY-MM-DD', 'Asia/Ho_Chi_Minh').format('DD/MM/YYYY')).join(', ')}` : ''}. Ca làm bù đã được gỡ bỏ khỏi lịch và bạn có thể tạo lại lịch làm bù khác.`,
        metadata: { requestId: id, status: 'CANCELLED' },
      });
      if (notif) this.notifications.emitCreated(notif);

      return updated;
    });
  }

  async rejectCancelCompensatory(id: string, actor: AuthenticatedUser, payload?: DecideCancelCompensatoryDto) {
    const request = await this.prisma.employeeRequest.findUnique({
      where: { id },
      include: {
        department: true,
        user: { select: { profile: { select: { fullName: true } } } },
      },
    });
    if (!request) throw notFound('REQUEST_NOT_FOUND', 'Yêu cầu không tồn tại');

    const isGlobalAdmin = actor.roles.includes('ADMIN') || this.scope.isGlobalAdmin(actor);
    const isDeptLeader = request.department?.leaderUserId === actor.userId;
    const canDeptAccess = request.departmentId ? await this.scope.canAccessDepartmentAsync(actor, request.departmentId) : false;
    const isHr = await this.isHrActor(actor);

    if (!isGlobalAdmin && !isDeptLeader && !canDeptAccess && !isHr) {
      throw forbidden('FORBIDDEN', 'Bạn không có quyền từ chối hủy yêu cầu này.');
    }

    const meta = (typeof request.attachmentMetadata === 'object' && request.attachmentMetadata !== null)
      ? { ...(request.attachmentMetadata as Record<string, any>) }
      : {};

    if (!meta.cancellationRequested) {
      throw badRequest('NOT_REQUESTED', 'Yêu cầu này không có đề xuất xin hủy.');
    }

    const actorProfile = await this.prisma.employeeProfile.findUnique({
      where: { userId: actor.userId },
      select: { fullName: true },
    });
    const actorName = actorProfile?.fullName || 'Leader';

    const updatedMeta = {
      ...meta,
      cancellationRequested: false,
      cancellationRejected: true,
      cancellationRejectedBy: actor.userId,
      cancellationRejectedByName: actorName,
      cancellationRejectedAt: new Date().toISOString(),
      cancellationRejectReason: payload?.note?.trim() || 'Leader không đồng ý hủy ca làm bù',
    };

    const updated = await this.prisma.employeeRequest.update({
      where: { id },
      data: {
        attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
      },
    });

    await this.prisma.$transaction(async (tx) => {
      const notif = await this.notifications.createForUsers(tx as any, [request.userId], {
        type: NotificationType.SYSTEM,
        title: 'Từ chối hủy ca làm bù',
        body: `Leader ${actorName} đã từ chối yêu cầu hủy ca làm bù của bạn. Lý do: ${payload?.note?.trim() || 'Không chấp thuận'}. Ca làm bù vẫn giữ nguyên theo lịch.`,
        metadata: { requestId: id },
      });
      if (notif) this.notifications.emitCreated(notif);
    });

    return updated;
  }

  async resubmitPurchaseByHr(id: string, payload: ResubmitPurchaseByHrDto, actor: AuthenticatedUser) {
    const isHr = await this.isHrActor(actor);
    const isRegionAdmin = this.scope.isRegionAdmin(actor);
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !isRegionAdmin) || this.scope.isGlobalAdmin(actor);
    if (!isHr && !isGlobalAdmin) {
      throw forbidden('HR_ONLY', 'Chỉ nhân sự HR hoặc Quản trị viên mới có quyền điều chỉnh và trình lại đề xuất mua sắm.');
    }

    const request = await this.prisma.employeeRequest.findUnique({
      where: { id },
      include: {
        user: { select: { profile: { select: { fullName: true } } } },
        department: true,
      },
    });
    if (!request) throw notFound('EMPLOYEE_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu nhân viên');
    if (request.type !== EmployeeRequestType.PURCHASE) {
      throw badRequest('INVALID_TYPE', 'Chức năng này chỉ áp dụng cho Đề xuất mua sắm (PURCHASE).');
    }

    const currentMeta = (typeof request.attachmentMetadata === 'object' && request.attachmentMetadata !== null)
      ? { ...(request.attachmentMetadata as Record<string, any>) }
      : {};
    const currentStage = currentMeta.stage || 'PENDING';

    if (currentStage !== 'REJECTED_TO_HR' && currentStage !== 'PENDING_HR' && currentStage !== 'PENDING_HR_PURCHASE') {
      throw badRequest('INVALID_STAGE', `Đơn đang ở giai đoạn ${currentStage}, không thể trình lại.`);
    }

    const actorProfile = await this.prisma.employeeProfile.findUnique({
      where: { userId: actor.userId },
      include: {
        bankAccounts: {
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }],
          take: 1,
        },
      },
    });
    const primaryBank = actorProfile?.bankAccounts?.[0];
    const actorName = actorProfile?.fullName || 'HR Phụ trách';
    const existingSteps = Array.isArray(currentMeta.approvalSteps) ? currentMeta.approvalSteps : [];

    const bankAccount = payload.bankAccount?.trim() || currentMeta.hrBank?.bankAccount || primaryBank?.accountNumber?.trim();
    const bankName = payload.bankName?.trim() || currentMeta.hrBank?.bankName || primaryBank?.bankName?.trim();
    const accountHolder = payload.accountHolder?.trim() || currentMeta.hrBank?.accountHolder || primaryBank?.accountName?.trim() || actorProfile?.fullName?.trim();

    if (!bankAccount || !bankName) {
      throw badRequest('HR_BANK_INFO_REQUIRED', 'Vui lòng cung cấp Số tài khoản và Tên ngân hàng nhận tiền.');
    }

    const hrBank = {
      bankAccount,
      bankName,
      accountHolder: accountHolder || 'HR Phụ trách',
    };

    const newAmount = payload.amount !== undefined && Number(payload.amount) > 0 ? Number(payload.amount) : Number(request.amount || 0);
    const explanationText = payload.explanation?.trim() || payload.note?.trim() || 'HR đã cập nhật báo giá / thông tin và trình lại Kế toán';
    const quoteList = payload.quoteUrls || payload.images;

    const newStep = {
      stage: currentStage,
      action: 'RESUBMITTED_BY_HR',
      actorId: actor.userId,
      actorName,
      note: explanationText,
      hrBank,
      amount: newAmount,
      quoteUrls: quoteList,
      at: new Date().toISOString(),
    };

    const updatedMeta = {
      ...currentMeta,
      stage: 'PENDING_ACCOUNTANT',
      hrBank,
      ...(quoteList ? { quoteUrls: quoteList } : {}),
      hrResubmittedAt: new Date().toISOString(),
      hrResubmittedBy: actor.userId,
      hrExplanation: explanationText,
      approvalSteps: [...existingSteps, newStep],
    };

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.employeeRequest.update({
        where: { id },
        data: {
          amount: newAmount,
          attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
        },
      });

      const accountantUserIds = await this.findAccountantUserIds(tx);
      if (accountantUserIds.length > 0) {
        const notif = await this.notifications.createForUsers(tx, accountantUserIds, {
          type: NotificationType.SYSTEM,
          title: 'Đề xuất mua sắm đã được HR trình lại',
          body: `HR đã điều chỉnh và trình lại đề xuất "${request.title}" (${newAmount.toLocaleString('vi-VN')} VNĐ). Mời Kế toán xem xét giải ngân.`,
          metadata: { requestId: id },
        });
        this.notifications.emitCreated(notif);
      }

      const reqNotif = await this.notifications.createForUsers(tx, [request.userId], {
        type: NotificationType.SYSTEM,
        title: 'Đề xuất mua sắm đã được trình lại',
        body: `Đề xuất "${request.title}" đã được HR cập nhật thông tin và trình lại cho Kế toán giải ngân.`,
        metadata: { requestId: id },
      });
      this.notifications.emitCreated(reqNotif);

      return updated;
    });
  }

  async fulfillPurchaseByHr(id: string, payload: FulfillPurchaseByHrDto, actor: AuthenticatedUser) {
    const isHr = await this.isHrActor(actor);
    const isRegionAdmin = this.scope.isRegionAdmin(actor);
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !isRegionAdmin) || this.scope.isGlobalAdmin(actor);
    if (!isHr && !isGlobalAdmin) {
      throw forbidden('HR_ONLY', 'Chỉ nhân sự HR hoặc Quản trị viên mới có quyền hoàn tất mua hàng và bàn giao.');
    }

    const request = await this.prisma.employeeRequest.findUnique({
      where: { id },
      include: {
        user: { select: { profile: { select: { fullName: true } } } },
        department: true,
      },
    });
    if (!request) throw notFound('EMPLOYEE_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu nhân viên');
    if (request.type !== EmployeeRequestType.PURCHASE) {
      throw badRequest('INVALID_TYPE', 'Chức năng này chỉ áp dụng cho Đề xuất mua sắm (PURCHASE).');
    }

    const currentMeta = (typeof request.attachmentMetadata === 'object' && request.attachmentMetadata !== null)
      ? { ...(request.attachmentMetadata as Record<string, any>) }
      : {};
    const currentStage = currentMeta.stage || 'PENDING';

    if (currentStage !== 'PENDING_HR_PURCHASE') {
      throw badRequest('INVALID_STAGE', `Đơn đang ở giai đoạn ${currentStage}, chưa thể hoàn tất mua sắm.`);
    }

    const actorProfile = await this.prisma.employeeProfile.findUnique({ where: { userId: actor.userId } });
    const actorName = actorProfile?.fullName || 'HR Phụ trách';
    const existingSteps = Array.isArray(currentMeta.approvalSteps) ? currentMeta.approvalSteps : [];

    const receiptUrls = payload.receiptUrls && payload.receiptUrls.length > 0
      ? payload.receiptUrls
      : (payload.receiptUrl ? [payload.receiptUrl] : (payload.images || []));
    const deliveryProofUrls = payload.deliveryProofUrls || [];

    const fulfillment = {
      receiptUrls,
      deliveryProofUrls,
      actualAmount: payload.actualAmount !== undefined ? Number(payload.actualAmount) : Number(request.amount || 0),
      note: payload.note?.trim() || 'HR đã mua hàng và bàn giao thành công',
      fulfilledAt: new Date().toISOString(),
      fulfilledBy: actor.userId,
      fulfilledByName: actorName,
    };

    const newStep = {
      stage: 'PENDING_HR_PURCHASE',
      action: 'PURCHASE_FULFILLED',
      actorId: actor.userId,
      actorName,
      note: fulfillment.note,
      fulfillment,
      at: new Date().toISOString(),
    };

    const updatedMeta = {
      ...currentMeta,
      stage: 'PURCHASE_FULFILLED',
      fulfillment,
      approvalSteps: [...existingSteps, newStep],
    };

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.employeeRequest.update({
        where: { id },
        data: {
          status: EmployeeRequestStatus.APPROVED,
          decidedByUserId: actor.userId,
          decidedAt: new Date(),
          attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
        },
      });

      // Thông báo cho người đề xuất (kèm thông báo bàn giao thành công)
      const reqNotif = await this.notifications.createForUsers(tx, [request.userId], {
        type: NotificationType.SYSTEM,
        title: 'Mua sắm và bàn giao thành công',
        body: `Đề xuất mua sắm "${request.title}" đã được HR mua hàng và hoàn tất bàn giao. Vui lòng kiểm tra và tiếp nhận sản phẩm!`,
        metadata: {
          requestId: id,
          receiptUrls,
          deliveryProofUrls,
        },
      });
      this.notifications.emitCreated(reqNotif);

      // Thông báo cho Kế toán biết việc mua sắm đã hoàn tất (kèm hóa đơn chứng từ)
      const accountantUserIds = await this.findAccountantUserIds(tx);
      if (accountantUserIds.length > 0) {
        const notif = await this.notifications.createForUsers(tx, accountantUserIds, {
          type: NotificationType.SYSTEM,
          title: 'Đề xuất mua sắm đã hoàn tất mua hàng',
          body: `HR đã hoàn tất mua hàng cho đơn "${request.title}" và tải lên chứng từ/hóa đơn.`,
          metadata: { requestId: id },
        });
        this.notifications.emitCreated(notif);
      }

      return updated;
    });
  }


  async confirmReceipt(id: string, payload: ConfirmReceiptDto, actor: AuthenticatedUser) {
    const request = await this.prisma.employeeRequest.findUnique({
      where: { id },
      include: {
        user: { select: { profile: { select: { fullName: true } } } },
        department: true,
      },
    });
    if (!request) throw notFound('EMPLOYEE_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu nhân viên');
    if (request.type !== EmployeeRequestType.PURCHASE) {
      throw badRequest('INVALID_TYPE', 'Chức năng xác nhận nhận hàng chỉ áp dụng cho Đề xuất mua sắm (PURCHASE).');
    }

    const isOwner = request.userId === actor.userId;
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !this.scope.isRegionAdmin(actor)) || this.scope.isGlobalAdmin(actor);
    const isHr = await this.isHrActor(actor);
    if (!isOwner && !isGlobalAdmin && !isHr) {
      throw forbidden('FORBIDDEN', 'Chỉ người đề xuất mua hàng hoặc HR mới có quyền xác nhận nhận hàng.');
    }

    const currentMeta = (typeof request.attachmentMetadata === 'object' && request.attachmentMetadata !== null)
      ? { ...(request.attachmentMetadata as Record<string, any>) }
      : {};

    const receiptStatus = payload.confirmed ? 'CONFIRMED' : 'REJECTED';
    const existingSteps = Array.isArray(currentMeta.approvalSteps) ? currentMeta.approvalSteps : [];
    const actorProfile = await this.prisma.employeeProfile.findUnique({ where: { userId: actor.userId } });
    const actorName = actorProfile?.fullName || 'Người nhận';

    const newStep = {
      stage: 'RECEIPT_CONFIRMATION',
      action: receiptStatus === 'CONFIRMED' ? 'RECEIPT_CONFIRMED' : 'RECEIPT_REJECTED',
      actorId: actor.userId,
      actorName,
      note: payload.note?.trim() || (payload.confirmed ? 'Đã nhận đủ hàng hóa' : 'Từ chối nhận hàng'),
      at: new Date().toISOString(),
    };

    const updatedMeta = {
      ...currentMeta,
      receiptStatus,
      receiptNote: payload.note?.trim(),
      receiptConfirmedAt: new Date().toISOString(),
      receiptConfirmedBy: actor.userId,
      receiptConfirmedByName: actorName,
      approvalSteps: [...existingSteps, newStep],
    };

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.employeeRequest.update({
        where: { id },
        data: {
          attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
        },
      });

      const hrUserIds = await this.findHrUserIds(tx);
      if (hrUserIds.length > 0) {
        const notif = await this.notifications.createForUsers(tx, hrUserIds, {
          type: NotificationType.SYSTEM,
          title: payload.confirmed ? 'Nhân viên đã nhận hàng' : 'Nhân viên từ chối nhận hàng',
          body: `${actorName} ${payload.confirmed ? 'đã xác nhận nhận đủ hàng' : 'đã từ chối nhận hàng'} cho đơn "${request.title}".${payload.note ? ` Ghi chú: ${payload.note}` : ''}`,
          metadata: { requestId: id, receiptStatus },
        });
        if (notif) this.notifications.emitCreated(notif);
      }

      return updated;
    });
  }

  private departmentFilter(
    requestedDepartmentId: string | undefined,
    visibleDepartmentIds: string[] | null,
  ): string | Prisma.StringFilter<'EmployeeRequest'> | undefined {
    if (visibleDepartmentIds === null) return requestedDepartmentId;
    if (requestedDepartmentId) {
      return visibleDepartmentIds.includes(requestedDepartmentId)
        ? requestedDepartmentId
        : { in: ['00000000-0000-0000-0000-000000000000'] };
    }
    return { in: visibleDepartmentIds.length ? visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'] };
  }

  private assertFinancialRequest(dto: CreateEmployeeRequestDto): void {
    const financialTypes = new Set<EmployeeRequestType>([
      EmployeeRequestType.ADVANCE,
      EmployeeRequestType.EXPENSE,
    ]);
    if (financialTypes.has(dto.type) && (dto.amount === undefined || dto.amount <= 0)) {
      throw badRequest('EMPLOYEE_REQUEST_AMOUNT_REQUIRED', 'Yêu cầu tài chính phải có số tiền hợp lệ');
    }
  }

  private async isAccountantActor(actor: AuthenticatedUser): Promise<boolean> {
    if (this.scope.isRegionAdmin(actor)) return false;
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !this.scope.isRegionAdmin(actor)) || this.scope.isGlobalAdmin(actor);
    const accountantRoleCodes = [
      'ACCOUNTANT',
      'ACCOUNTANT_LEAD',
      'ACCOUNTANT_PAYROLL',
      'ACCOUNTANT_TAX',
      'ACCOUNTANT_GENERAL',
      'ACCOUNTING',
      'ACC',
      'DIRECTOR',
      'KETOAN',
      'KE_TOAN',
      'KT',
      'CHIEF_ACCOUNTANT',
      'LEAD_ACCOUNTANT',
      'ACCOUNTANT_MEMBER',
      'ACCOUNTANT_STAFF',
      'ACCOUNTING_STAFF',
      'THU_QUY',
    ];
    if (
      isGlobalAdmin ||
      actor.roles.some((r) => accountantRoleCodes.includes(r.toUpperCase()) || r.toUpperCase().includes('ACCOUNTANT') || r.toUpperCase().includes('KETOAN'))
    ) {
      return true;
    }
    const user = await this.prisma.user.findUnique({
      where: { id: actor.userId },
      select: {
        ledDepartments: {
          select: { name: true, code: true },
        },
        departmentLinks: {
          select: { department: { select: { name: true, code: true } } },
        },
        profile: {
          select: {
            position: {
              select: { name: true, code: true },
            },
          },
        },
      },
    });
    if (!user) return false;

    // Check position (chức danh kế toán viên, kế toán tổng hợp, thủ quỹ...)
    const posName = user.profile?.position?.name?.toLowerCase() || '';
    const posCode = user.profile?.position?.code?.toUpperCase() || '';
    if (
      posName.includes('kế toán') ||
      posName.includes('tài chính') ||
      posName.includes('thủ quỹ') ||
      posName.includes('accountant') ||
      ['KT', 'TC', 'ACC', 'ACCOUNTANT', 'KETOAN'].includes(posCode)
    ) {
      return true;
    }

    const isLed = user.ledDepartments.some(
      (d) =>
        d.name.toLowerCase().includes('kế toán') ||
        d.name.toLowerCase().includes('tài chính') ||
        ['KT', 'TC', 'ACC', 'ACCOUNTING'].includes(d.code?.toUpperCase() || ''),
    );
    if (isLed) return true;
    const isMember = user.departmentLinks.some(
      (l) =>
        l.department.name.toLowerCase().includes('kế toán') ||
        l.department.name.toLowerCase().includes('tài chính') ||
        ['KT', 'TC', 'ACC', 'ACCOUNTING'].includes(l.department.code?.toUpperCase() || ''),
    );
    return isMember;
  }

  async isAccountingLeaderOnly(actor: AuthenticatedUser): Promise<boolean> {
    if (this.scope.isRegionAdmin(actor)) return false;

    // 1. Kiểm tra roles chuyên biệt cho Trưởng phòng Kế toán
    const normalizedRoles = (actor.roles || []).map((r) => r.toUpperCase());
    const isLeadRole = normalizedRoles.some((r) =>
      [
        'ACCOUNTANT_LEAD',
        'CHIEF_ACCOUNTANT',
        'KT_TRUONG',
        'LEAD_ACCOUNTANT',
        'TRUONG_PHONG_KE_TOAN',
        'TP_KETOAN',
        'TP_KE_TOAN',
      ].includes(r),
    );
    if (isLeadRole) {
      return true;
    }

    // 2. Query thông tin người dùng từ DB (phòng ban lãnh đạo & chức vụ)
    const user = await this.prisma.user.findUnique({
      where: { id: actor.userId },
      select: {
        ledDepartments: {
          select: { name: true, code: true },
        },
        profile: {
          select: {
            position: {
              select: { name: true, code: true },
            },
          },
        },
      },
    });

    if (!user) return false;

    // 3. Chức danh (Position) là Kế toán trưởng hoặc Trưởng phòng kế toán / tài chính
    const posName = user.profile?.position?.name?.toLowerCase() || '';
    const posCode = user.profile?.position?.code?.toUpperCase() || '';
    const isChiefPosition =
      posName.includes('kế toán trưởng') ||
      posName.includes('trưởng phòng kế toán') ||
      posName.includes('trưởng ban tài chính') ||
      posName.includes('lead kế toán') ||
      posName.includes('trưởng nhóm kế toán') ||
      ['KTT', 'KT_TRUONG', 'TP_KT', 'ACCOUNTANT_LEAD', 'CHIEF_ACCOUNTANT'].includes(posCode);

    if (isChiefPosition) {
      return true;
    }

    // 4. Lãnh đạo (Leader) phòng ban Kế toán/Tài chính
    const leadsAccountingDept = (user.ledDepartments || []).some((d) => {
      const dName = d.name.toLowerCase();
      const dCode = d.code?.toUpperCase() || '';
      return (
        dName.includes('kế toán') ||
        dName.includes('tài chính') ||
        ['KT', 'TC', 'ACC', 'ACCOUNTING'].includes(dCode)
      );
    });

    return leadsAccountingDept;
  }

  private async isAccountantLeadActor(actor: AuthenticatedUser): Promise<boolean> {
    return this.isAccountingLeaderOnly(actor);
  }

  private async isPayrollAccountantActor(actor: AuthenticatedUser): Promise<boolean> {
    if (this.scope.isRegionAdmin(actor)) return false;

    const normalizedRoles = (actor.roles || []).map((r) => r.toUpperCase());
    if (normalizedRoles.includes('ACCOUNTANT_PAYROLL')) {
      return true;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: actor.userId },
      select: {
        profile: {
          select: {
            position: {
              select: { name: true, code: true },
            },
          },
        },
      },
    });
    if (!user) return false;

    const posName = user.profile?.position?.name?.toLowerCase() || '';
    const posCode = user.profile?.position?.code?.toUpperCase() || '';
    return posName.includes('kế toán lương') || posCode === 'POS_ACCOUNTANT_PAYROLL';
  }

  private isCskhDepartmentName(name?: string | null, description?: string | null): boolean {
    const combined = `${name || ''} ${description || ''}`.toLowerCase();
    return combined.includes('cskh') || combined.includes('chăm sóc khách hàng');
  }

  private async assertCanDecideOvertimeRequest(
    actor: AuthenticatedUser,
    request: {
      departmentId: string | null;
      department?: { id?: string; name?: string | null; description?: string | null; leaderUserId?: string | null } | null;
      attachmentMetadata?: unknown;
    },
    targetDeptId: string | null,
    canDeptAccess: boolean,
    isHr: boolean,
    isGlobalAdmin: boolean,
    isRegionAdmin: boolean,
    actionVerb: 'phê duyệt' | 'từ chối',
  ): Promise<void> {
    const meta =
      typeof request.attachmentMetadata === 'object' && request.attachmentMetadata !== null
        ? (request.attachmentMetadata as Record<string, any>)
        : {};
    const otPercent = Number(meta.proposedPercent || meta.percent || meta.rate || 100);

    if (otPercent <= 100) {
      if (!canDeptAccess && !isHr && !isGlobalAdmin) {
        throw forbidden('FORBIDDEN_DEPARTMENT_SCOPE', `Bạn không có quyền ${actionVerb} yêu cầu làm thêm giờ của phòng ban này.`);
      }
      return;
    }

    const canRegionAdminDecide = isRegionAdmin && canDeptAccess;
    let isCskhLeader = false;
    if (targetDeptId && canDeptAccess) {
      const dept =
        request.department && (!request.departmentId || request.departmentId === targetDeptId)
          ? request.department
          : await this.prisma.department.findUnique({
              where: { id: targetDeptId },
              select: { name: true, description: true, leaderUserId: true },
            });
      if (this.isCskhDepartmentName(dept?.name, dept?.description)) {
        const ledDeptIds = await this.scope.getLedDepartmentIds(actor);
        isCskhLeader = dept?.leaderUserId === actor.userId || ledDeptIds.includes(targetDeptId);
      }
    }

    if (!isHr && !isGlobalAdmin && !canRegionAdminDecide && !isCskhLeader) {
      if (isRegionAdmin && !canDeptAccess) {
        throw forbidden('FORBIDDEN_DEPARTMENT_SCOPE', 'Admin miền chỉ có quyền xử lý đơn làm thêm giờ thuộc miền mình quản lý.');
      }
      throw forbidden(
        'HR_ADMIN_ONLY_APPROVAL',
        `Đơn làm thêm giờ (OT) mức từ 150% trở lên thuộc thẩm quyền ${actionVerb} của Nhân sự (HR), Leader CSKH, Ban Giám Đốc hoặc Admin miền phụ trách.`,
      );
    }
  }

  private async isHrActor(actor: AuthenticatedUser): Promise<boolean> {
    if (this.scope.isRegionAdmin(actor)) return false;
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !this.scope.isRegionAdmin(actor)) || this.scope.isGlobalAdmin(actor);
    if (isGlobalAdmin || actor.roles.some((r) => ['HR', 'HUMAN_RESOURCE', 'HR_MANAGER', 'DIRECTOR'].includes(r))) {
      return true;
    }
    const user = await this.prisma.user.findUnique({
      where: { id: actor.userId },
      select: {
        ledDepartments: {
          select: { name: true, code: true },
        },
        departmentLinks: {
          select: { department: { select: { name: true, code: true } } },
        },
      },
    });
    if (!user) return false;
    const isLed = user.ledDepartments.some(
      (d) =>
        d.name.toLowerCase().includes('nhân sự') ||
        d.name.toLowerCase().includes('hr') ||
        ['HR', 'NS', 'NHAN_SU'].includes(d.code?.toUpperCase() || ''),
    );
    if (isLed) return true;
    const isMember = user.departmentLinks.some(
      (l) =>
        l.department.name.toLowerCase().includes('nhân sự') ||
        l.department.name.toLowerCase().includes('hr') ||
        ['HR', 'NS', 'NHAN_SU'].includes(l.department.code?.toUpperCase() || ''),
    );
    return isMember;
  }

  private async findAccountantUserIds(tx: Prisma.TransactionClient | PrismaService): Promise<string[]> {
    const users = await tx.user.findMany({
      where: {
        accountStatus: 'ACTIVE',
        OR: [
          { roles: { some: { role: { code: { in: ['ACCOUNTANT', 'ACCOUNTING', 'ACC'] } } } } },
          { ledDepartments: { some: { name: { contains: 'Kế toán', mode: 'insensitive' } } } },
          { ledDepartments: { some: { name: { contains: 'Tài chính', mode: 'insensitive' } } } },
          { ledDepartments: { some: { code: { in: ['KT', 'TC', 'ACC', 'ACCOUNTING'] } } } },
          { departmentLinks: { some: { department: { name: { contains: 'Kế toán', mode: 'insensitive' } } } } },
        ],
      },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  private async findHrUserIds(tx: Prisma.TransactionClient | PrismaService): Promise<string[]> {
    const users = await tx.user.findMany({
      where: {
        accountStatus: 'ACTIVE',
        OR: [
          { roles: { some: { role: { code: { in: ['HR', 'HUMAN_RESOURCE', 'HR_MANAGER'] } } } } },
          { ledDepartments: { some: { name: { contains: 'Nhân sự', mode: 'insensitive' } } } },
          { ledDepartments: { some: { name: { contains: 'HR', mode: 'insensitive' } } } },
          { ledDepartments: { some: { code: { in: ['HR', 'NS', 'NHAN_SU'] } } } },
          { departmentLinks: { some: { department: { name: { contains: 'Nhân sự', mode: 'insensitive' } } } } },
        ],
      },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  private async findRelevantAdminUserIds(
    departmentId: string,
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<string[]> {
    const dept = await tx.department.findUnique({
      where: { id: departmentId },
      select: { branch: { select: { regionId: true } } },
    });
    const regionId = dept?.branch?.regionId;

    const admins = await tx.user.findMany({
      where: {
        accountStatus: 'ACTIVE',
        roles: {
          some: {
            role: { code: { in: ['ADMIN', 'DIRECTOR', 'GIAM_DOC'] } },
            OR: [
              { scopeType: RoleScopeType.GLOBAL },
              { scopeId: null },
              ...(regionId ? [{ scopeType: RoleScopeType.REGION, scopeId: regionId }] : []),
            ],
          },
        },
      },
      select: { id: true },
    });

    return admins.map((a) => a.id);
  }

  async exportDailyTransactions(query: ExportTransactionsQueryDto, actor: AuthenticatedUser) {
    const isAccountingLead = await this.isAccountingLeaderOnly(actor);
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !this.scope.isRegionAdmin(actor)) || this.scope.isGlobalAdmin(actor);
    if (!isAccountingLead && !isGlobalAdmin) {
      throw forbidden(
        'FINANCIAL_EXPORT_ACCOUNTANT_LEAD_ONLY',
        'Chỉ có duy nhất Trưởng phòng Kế toán mới có quyền xuất Excel tài chính.',
      );
    }

    // Xử lý khoảng thời gian (theo ngày hoặc từ ngày - đến ngày hoặc Tất cả)
    let dateFilter: Prisma.DateTimeFilter | undefined = undefined;
    if (query.date && query.date !== 'ALL') {
      const startOfDay = new Date(`${query.date}T00:00:00.000+07:00`);
      const endOfDay = new Date(`${query.date}T23:59:59.999+07:00`);
      dateFilter = { gte: startOfDay, lte: endOfDay };
    } else if (query.fromDate && query.toDate) {
      const startOfDay = new Date(`${query.fromDate}T00:00:00.000+07:00`);
      const endOfDay = new Date(`${query.toDate}T23:59:59.999+07:00`);
      dateFilter = { gte: startOfDay, lte: endOfDay };
    } else if (query.fromDate) {
      dateFilter = { gte: new Date(`${query.fromDate}T00:00:00.000+07:00`) };
    } else if (query.toDate) {
      dateFilter = { lte: new Date(`${query.toDate}T23:59:59.999+07:00`) };
    }

    const financialTypes = [EmployeeRequestType.EXPENSE, EmployeeRequestType.ADVANCE, EmployeeRequestType.PURCHASE];
    let typeFilter: any = { in: financialTypes };
    if (query.type && query.type !== 'ALL') {
      typeFilter = query.type as EmployeeRequestType;
    }

    const where: Prisma.EmployeeRequestWhereInput = {
      ...(dateFilter ? { createdAt: dateFilter } : {}),
      type: typeFilter,
      ...(query.status && query.status !== 'ALL' ? { status: query.status as EmployeeRequestStatus } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    };

    const requests = await this.prisma.employeeRequest.findMany({
      where,
      include: {
        user: {
          select: {
            userCode: true,
            email: true,
            phone: true,
            profile: {
              select: {
                fullName: true,
                bankAccounts: {
                  select: {
                    bankName: true,
                    accountNumber: true,
                    accountName: true,
                    isPrimary: true,
                  },
                },
              },
            },
          },
        },
        department: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Lọc theo VAT nếu có tùy chọn
    const filteredRequests = requests.filter((r) => {
      const meta = (typeof r.attachmentMetadata === 'object' && r.attachmentMetadata !== null)
        ? (r.attachmentMetadata as Record<string, any>)
        : {};
      const hasVat = Boolean(meta.hasVat);
      if (query.vatOption === 'WITH_VAT') return hasVat;
      if (query.vatOption === 'NO_VAT') return !hasVat;
      return true;
    });

    // Tạo file Excel với ExcelJS
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Movie Legend HRM';
    workbook.created = new Date();

    const worksheet = workbook.addWorksheet('Đề Xuất Mua Hàng & Kế Toán', {
      views: [{ showGridLines: true }],
    });

    // Header bảng lớn
    worksheet.mergeCells('A1:M1');
    const mainHeader = worksheet.getCell('A1');
    mainHeader.value = 'Đề xuất mua hàng HCNS & Kế toán theo dõi';
    mainHeader.font = { name: 'Arial', size: 16, bold: true, color: { argb: 'FF000000' } };
    mainHeader.alignment = { vertical: 'middle', horizontal: 'center' };
    mainHeader.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFB4C6E7' }, // Xanh lam nhạt giống trong ảnh mẫu
    };
    worksheet.getRow(1).height = 36;

    // Dòng tiêu đề 13 cột (Row 2)
    const headerRow = worksheet.addRow([
      'Ngày',
      'Người đề xuất',
      'Trưởng bộ phận\nđề xuất',
      'Nội dung đề xuất',
      'Xác nhận đề\nxuất',
      'Số tiền theo\nhóa đơn',
      'Hóa đơn\nVAT',
      'Trạng thái',
      'Người cập\nnhật',
      'Ghi chú',
      'Công ty',
      'Kế Toán\nCheck',
      'Chứng từ / Bill\nđính kèm',
    ]);

    headerRow.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF000000' } };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    headerRow.height = 32;

    headerRow.eachCell((cell: any) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE2EFDA' }, // Xanh lá pastel nhạt như tiêu đề bảng mẫu
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF548235' } },
        left: { style: 'thin', color: { argb: 'FF548235' } },
        bottom: { style: 'thin', color: { argb: 'FF548235' } },
        right: { style: 'thin', color: { argb: 'FF548235' } },
      };
    });

    const getImageBufferAndExt = async (rawUrl: string): Promise<{ buffer: Buffer; extension: 'jpeg' | 'png' | 'gif' } | null> => {
      try {
        if (!rawUrl || typeof rawUrl !== 'string') return null;
        const clean = rawUrl.trim();

        if (clean.includes('/uploads/') || clean.startsWith('uploads/') || clean.startsWith('/storage/') || clean.startsWith('storage/')) {
          const relativePart = clean.replace(/^.*\/uploads\//, '').replace(/^.*\/storage\//, '').replace(/^\/+/, '');
          const localPath = path.resolve(process.cwd(), 'storage', relativePart);
          if (fs.existsSync(localPath)) {
            const buf = fs.readFileSync(localPath);
            const ext = relativePart.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
            return { buffer: buf, extension: ext };
          }
        }

        if (clean.startsWith('http://') || clean.startsWith('https://')) {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 4000);
          const response = await fetch(clean, { signal: controller.signal });
          clearTimeout(timeoutId);
          if (response.ok) {
            const arrayBuf = await response.arrayBuffer();
            const buf = Buffer.from(arrayBuf);
            const ext = clean.toLowerCase().includes('.png') ? 'png' : 'jpeg';
            return { buffer: buf, extension: ext };
          }
        }
      } catch {
        // Fallback silently if image cannot be read/downloaded
      }
      return null;
    };

    let totalAmount = 0;
    for (const req of filteredRequests) {
      const meta = (typeof req.attachmentMetadata === 'object' && req.attachmentMetadata !== null)
        ? (req.attachmentMetadata as Record<string, any>)
        : {};
      const amountNum = Number(req.amount || 0);
      totalAmount += amountNum;

      const hasVat = Boolean(meta.hasVat);
      const reqAny = req as any;
      const deptName = reqAny.department?.name || 'HCNS';
      const submitterName = reqAny.user?.profile?.fullName || reqAny.user?.userCode || 'Nhân viên';
      
      // Tìm tên Trưởng bộ phận duyệt bước 1 nếu có
      const leaderStep = Array.isArray(meta.approvalSteps)
        ? meta.approvalSteps.find((s: any) => s.stage === 'PENDING_LEADER' || s.action === 'APPROVED')
        : null;
      const leaderName = leaderStep?.actorName || reqAny.department?.leader?.profile?.fullName || reqAny.department?.leader?.userCode || submitterName;

      // 1. Ngày
      const reqDate = new Date(req.createdAt);
      const formattedDate = `${String(reqDate.getDate()).padStart(2, '0')}/${String(reqDate.getMonth() + 1).padStart(2, '0')}/${reqDate.getFullYear()}`;

      // 5. Xác nhận đề xuất
      const confirmDept = deptName.toUpperCase().includes('NHÂN SỰ') || deptName.toUpperCase().includes('HR') || deptName.toUpperCase().includes('HCNS')
        ? 'HCNS'
        : deptName;

      // 7. Hóa đơn VAT
      let vatStatus = hasVat ? 'Hoàn tất' : 'Không có VAT';
      if (meta.vatStatus) vatStatus = meta.vatStatus;
      else if (hasVat && req.status === EmployeeRequestStatus.PENDING) vatStatus = 'Đang xử lý';

      // 8. Trạng thái
      let statusText = 'Đang xử lý';
      if (req.status === EmployeeRequestStatus.APPROVED || meta.stage === 'DISBURSED') statusText = 'Đã thanh toán';
      else if (req.status === EmployeeRequestStatus.REJECTED) statusText = 'Đã từ chối';

      // 9. Người cập nhật
      const lastStep = Array.isArray(meta.approvalSteps) && meta.approvalSteps.length > 0
        ? meta.approvalSteps[meta.approvalSteps.length - 1]
        : null;
      const updatedBy = meta.purchasedByHrName || lastStep?.actorName || 'Th thủy';

      // 10. Ghi chú
      let noteText = meta.note || (hasVat ? 'Đã về hóa đơn' : 'Không có hóa đơn');
      if (meta.vatStatus === 'Chưa về hóa đơn') noteText = 'chưa về hóa đơn';
      if (meta.rejectReason) noteText = `Từ chối: ${meta.rejectReason}`;

      // 11. Công ty
      const companyName = deptName.toLowerCase().includes('tech') ? 'Movie Tech' : 'MovieLegend';

      // 12. Kế toán check
      const accountantCheck = req.status === EmployeeRequestStatus.APPROVED ? 'ok' : 'Chờ check';

      // 13. Chứng từ / Bill đính kèm
      let rawBillUrl: string | null =
        meta.disbursementProofUrl ||
        (Array.isArray(meta.images) && meta.images.length > 0 ? meta.images[0] : null) ||
        meta.image ||
        meta.imageUrl ||
        meta.billProofUrl ||
        meta.proofUrl ||
        meta.transferProofUrl ||
        (Array.isArray(meta.files) && meta.files.length > 0 ? meta.files[0] : null) ||
        null;

      if (!rawBillUrl && Array.isArray(meta.approvalSteps)) {
        for (const step of meta.approvalSteps) {
          if (step.disbursementProofUrl) {
            rawBillUrl = step.disbursementProofUrl;
            break;
          }
          if (step.proofUrl) {
            rawBillUrl = step.proofUrl;
            break;
          }
        }
      }

      let billProofUrl: string | null = null;
      if (rawBillUrl && typeof rawBillUrl === 'string' && rawBillUrl.trim().length > 0) {
        const cleanUrl = rawBillUrl.trim();
        if (cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://')) {
          billProofUrl = cleanUrl;
        } else {
          const rawBase =
            process.env.PUBLIC_API_URL ||
            process.env.API_URL ||
            process.env.APP_URL ||
            process.env.BACKEND_URL ||
            'http://180.93.165.243:3000';
          const baseUrl = rawBase.replace(/\/api\/v\d+\/?$/, '').replace(/\/+$/, '');
          const normalizedPath = cleanUrl.startsWith('/') ? cleanUrl : `/${cleanUrl}`;
          billProofUrl = `${baseUrl}${normalizedPath}`;
        }
      }

      const row = worksheet.addRow([
        formattedDate,
        submitterName,
        leaderName,
        req.title + (req.content ? ` - ${req.content}` : ''),
        confirmDept,
        amountNum,
        vatStatus,
        statusText,
        updatedBy,
        noteText,
        companyName,
        accountantCheck,
        '',
      ]);

      row.font = { name: 'Arial', size: 9.5 };
      row.alignment = { vertical: 'middle' };
      row.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(2).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(3).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(6).numFmt = '#,##0';
      row.getCell(6).alignment = { vertical: 'middle', horizontal: 'right' };
      row.getCell(7).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(7).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"Đang xử lý, Hoàn tất, Chưa về hóa đơn, Không có VAT"'],
      };

      row.getCell(8).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(8).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"Đã thanh toán, Đang xử lý, Chờ thanh toán, Đã từ chối"'],
      };

      row.getCell(9).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(11).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(12).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(12).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"ok, Chờ check"'],
      };
      row.getCell(13).alignment = { vertical: 'middle', horizontal: 'center' };

      let billImageEmbedded = false;
      if (rawBillUrl) {
        const imgData = await getImageBufferAndExt(rawBillUrl);
        if (imgData) {
          try {
            const imageId = workbook.addImage({
              buffer: imgData.buffer as any,
              extension: imgData.extension,
            });
            const cellRange = `M${row.number}:M${row.number}`;
            worksheet.addImage(imageId, cellRange);
            billImageEmbedded = true;
            row.height = 95;
          } catch {
            // fallback
          }
        }
      }

      if (billImageEmbedded) {
        // Ảnh đã hiển thị trực tiếp trong ô, không để text để tránh bị chữ đè lên ảnh
        row.getCell(13).value = '';
      } else if (billProofUrl) {
        row.getCell(13).value = {
          text: 'Xem ảnh Bill 🔗',
          hyperlink: billProofUrl,
          tooltip: 'Bấm để xem ảnh chứng từ / Bill chuyển khoản',
        };
        row.getCell(13).font = { name: 'Arial', size: 9.5, color: { argb: 'FF0563C1' }, underline: true };
      } else {
        row.getCell(13).value = 'Không có bill';
        row.getCell(13).font = { name: 'Arial', size: 9.5, color: { argb: 'FF7F7F7F' } };
      }

      // Badge style cho Trạng thái
      if (statusText === 'Đã thanh toán') {
        row.getCell(8).fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFC00000' }, // Nền đỏ đậm
        };
        row.getCell(8).font = { name: 'Arial', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
      }

      row.eachCell((cell: any) => {
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
          left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
          bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
          right: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        };
      });
    }

    // Dòng tổng cộng
    const totalRow = worksheet.addRow([
      'Tổng cộng',
      '',
      '',
      `${filteredRequests.length} khoản chi`,
      '',
      totalAmount,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ]);
    worksheet.mergeCells(`A${totalRow.number}:C${totalRow.number}`);
    totalRow.font = { name: 'Arial', size: 10, bold: true };
    totalRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
    totalRow.getCell(4).alignment = { vertical: 'middle', horizontal: 'center' };
    totalRow.getCell(6).numFmt = '#,##0" đ"';
    totalRow.getCell(6).alignment = { vertical: 'middle', horizontal: 'right' };
    totalRow.eachCell((cell: any) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF2F2F2' },
      };
      cell.border = {
        top: { style: 'medium', color: { argb: 'FF808080' } },
        left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        bottom: { style: 'medium', color: { argb: 'FF808080' } },
        right: { style: 'thin', color: { argb: 'FFD9D9D9' } },
      };
    });

    // Độ rộng các cột
    worksheet.columns = [
      { width: 14 }, // 1. Ngày
      { width: 22 }, // 2. Người đề xuất
      { width: 22 }, // 3. Trưởng bộ phận đề xuất
      { width: 38 }, // 4. Nội dung đề xuất
      { width: 16 }, // 5. Xác nhận đề xuất
      { width: 18 }, // 6. Số tiền theo hóa đơn
      { width: 16 }, // 7. Hóa đơn VAT
      { width: 18 }, // 8. Trạng thái
      { width: 18 }, // 9. Người cập nhật
      { width: 24 }, // 10. Ghi chú
      { width: 16 }, // 11. Công ty
      { width: 14 }, // 12. Kế Toán Check
      { width: 35 }, // 13. Chứng từ / Bill đính kèm
    ];

    const dateLabel = query.date || (query.fromDate && query.toDate ? `${query.fromDate}-den-${query.toDate}` : new Date().toISOString().split('T')[0]);
    const buffer = await workbook.xlsx.writeBuffer();
    return {
      filename: `De-xuat-mua-hang-HCNS-Ke-toan-theo-doi-${dateLabel}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(buffer),
    };
  }

  async createExpenseFromPurchase(
    purchaseRequestId: string,
    payload: CreateExpenseFromPurchaseDto,
    actor: AuthenticatedUser,
  ) {
    const isHr = actor.roles.includes('HR') || actor.roles.includes('ADMIN');
    if (!isHr) {
      throw forbidden('FORBIDDEN', 'Chỉ nhân sự (HR) hoặc Ban Quản Trị mới có quyền thực hiện mua hàng và tạo yêu cầu thanh toán.');
    }

    const purchaseReq = await this.prisma.employeeRequest.findUnique({
      where: { id: purchaseRequestId },
      include: {
        user: { select: { id: true, userCode: true, profile: { select: { fullName: true } } } },
        department: { select: { id: true, name: true, leaderUserId: true } },
      },
    });

    if (!purchaseReq) {
      throw badRequest('NOT_FOUND', 'Không tìm thấy đề xuất mua hàng.');
    }

    if (purchaseReq.type !== EmployeeRequestType.PURCHASE) {
      throw badRequest('INVALID_TYPE', 'Đơn này không phải là đề xuất mua hàng.');
    }

    const hrProfile = await this.prisma.user.findUnique({
      where: { id: actor.userId },
      select: { userCode: true, profile: { select: { fullName: true } } },
    });
    const hrName = hrProfile?.profile?.fullName || hrProfile?.userCode || 'HR';
    const requesterName = purchaseReq.user?.profile?.fullName || purchaseReq.user?.userCode || 'Nhân viên';

    return this.prisma.$transaction(async (tx) => {
      const amountVal = Number(payload.amount || 0);
      const hasVat = Boolean(payload.hasVat);

      // Tạo đơn thanh toán (EXPENSE) mới với userId là người yêu cầu mua hàng ban đầu
      const newExpense = await tx.employeeRequest.create({
        data: {
          userId: purchaseReq.userId, // Tên người yêu cầu mua ban đầu
          departmentId: purchaseReq.departmentId,
          type: EmployeeRequestType.EXPENSE,
          title: `[Thanh toán mua hàng] ${purchaseReq.title}`,
          content: payload.note ? `${purchaseReq.content || ''}\n(HR ghi chú: ${payload.note})`.trim() : purchaseReq.content,
          amount: amountVal,
          attachmentMetadata: {
            purchaseRequestId: purchaseReq.id,
            purchasedByHrId: actor.userId,
            purchasedByHrName: hrName,
            requesterName,
            hasVat,
            bankAccount: payload.bankAccount || (purchaseReq.attachmentMetadata as any)?.hrBank?.bankAccount,
            bankName: payload.bankName || (purchaseReq.attachmentMetadata as any)?.hrBank?.bankName,
            accountHolder: payload.accountHolder || (purchaseReq.attachmentMetadata as any)?.hrBank?.accountHolder,
            images: payload.images || (payload.disbursementProofUrl ? [payload.disbursementProofUrl] : []),
            disbursementProofUrl: payload.disbursementProofUrl,
            stage: 'PENDING_ACCOUNTANT',
            approvalSteps: [
              {
                stage: 'PURCHASE_FULFILLED_BY_HR',
                action: 'PURCHASED_AND_REQUESTED_PAYMENT',
                actorId: actor.userId,
                actorName: hrName,
                note: payload.note || `HR (${hrName}) đã mua hàng xong và tạo yêu cầu thanh toán hoàn tiền.`,
                disbursementProofUrl: payload.disbursementProofUrl,
                at: new Date().toISOString(),
              },
            ],
          } as Prisma.InputJsonValue,
        },
      });

      // Cập nhật trạng thái đơn mua hàng ban đầu
      const purchaseMeta = (typeof purchaseReq.attachmentMetadata === 'object' && purchaseReq.attachmentMetadata !== null)
        ? { ...(purchaseReq.attachmentMetadata as Record<string, any>) }
        : {};
      const purchaseSteps = Array.isArray(purchaseMeta.approvalSteps) ? purchaseMeta.approvalSteps : [];

      purchaseSteps.push({
        stage: 'PENDING_HR_PURCHASE',
        action: 'FULFILLED',
        actorId: actor.userId,
        actorName: hrName,
        note: `HR (${hrName}) đã hoàn tất mua sắm và tạo đơn thanh toán #${newExpense.id.slice(0, 8)}.`,
        at: new Date().toISOString(),
      });

      await tx.employeeRequest.update({
        where: { id: purchaseReq.id },
        data: {
          status: EmployeeRequestStatus.APPROVED,
          attachmentMetadata: {
            ...purchaseMeta,
            stage: 'PURCHASE_FULFILLED',
            expenseRequestId: newExpense.id,
            purchasedByHrId: actor.userId,
            purchasedByHrName: hrName,
            approvalSteps: purchaseSteps,
          } as Prisma.InputJsonValue,
        },
      });

      // Thông báo cho Kế toán để thanh toán đơn mới tạo
      const accountantUserIds = await this.findAccountantUserIds(tx);
      if (accountantUserIds.length > 0) {
        const notif = await this.notifications.createForUsers(tx, accountantUserIds, {
          type: NotificationType.SYSTEM,
          title: 'Đơn thanh toán mua hàng từ HR',
          body: `HR ${hrName} đã mua hàng cho ${requesterName} và gửi yêu cầu thanh toán "${newExpense.title}" (${amountVal.toLocaleString('vi-VN')} VNĐ).`,
          metadata: { requestId: newExpense.id },
        });
        this.notifications.emitCreated(notif);
      }

      // Thông báo cho nhân viên yêu cầu mua hàng ban đầu
      const requesterNotif = await this.notifications.createForUsers(tx, [purchaseReq.userId], {
        type: NotificationType.SYSTEM,
        title: 'Đơn mua hàng đã được HR thực hiện',
        body: `HR ${hrName} đã hoàn tất mua hàng cho đơn "${purchaseReq.title}" và đang chuyển Kế toán thanh toán.`,
        metadata: { requestId: newExpense.id },
      });
      this.notifications.emitCreated(requesterNotif);

      return newExpense;
    });
  }

  async importPaymentFile(
    fileBuffer: Buffer | null,
    batchData: ImportPaymentBatchDto | null,
    actor: AuthenticatedUser,
  ) {
    const isAccountant = await this.isAccountantActor(actor);
    const isGlobalAdmin = (actor.roles.includes('ADMIN') && !this.scope.isRegionAdmin(actor)) || this.scope.isGlobalAdmin(actor);
    if (!isAccountant && !isGlobalAdmin) {
      throw forbidden('FORBIDDEN', 'Chỉ Kế toán hoặc Quản trị viên mới có quyền đẩy file thanh toán.');
    }

    let items: ImportPaymentItemDto[] = [];
    if (batchData?.items && batchData.items.length > 0) {
      items = batchData.items;
    } else if (fileBuffer) {
      const ExcelJS = require('exceljs');
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(fileBuffer);
      const worksheet = workbook.worksheets[0];

      worksheet.eachRow((row: any, rowNumber: number) => {
        if (rowNumber <= 4) return; // Bỏ qua header
        const cell2 = row.getCell(2).value;
        const cell1 = row.getCell(1).value;
        let idVal = '';
        if (cell2 && typeof cell2 === 'string' && cell2.trim().length >= 4) {
          idVal = cell2.trim();
        } else if (cell1 && typeof cell1 === 'string' && cell1.trim().length >= 4) {
          idVal = cell1.trim();
        }

        const amountCell = row.getCell(9).value || row.getCell(8).value || row.getCell(3).value;
        const amountNum = typeof amountCell === 'number' ? amountCell : parseFloat(String(amountCell || '0').replace(/[^0-9.-]+/g, ''));
        const statusVal = String(row.getCell(15).value || row.getCell(14).value || 'SUCCESS');
        const refCode = String(row.getCell(17).value || row.getCell(16).value || '');
        const note = String(row.getCell(16).value || row.getCell(8).value || '');

        if (idVal && idVal !== 'STT' && idVal !== 'Tổng cộng') {
          items.push({
            requestId: idVal,
            amount: isNaN(amountNum) ? undefined : amountNum,
            status: statusVal.toUpperCase().includes('FAIL') || statusVal.toUpperCase().includes('TỪ CHỐI') ? 'FAILED' : 'SUCCESS',
            bankRefCode: refCode || undefined,
            note: note || undefined,
          });
        }
      });
    }

    if (items.length === 0) {
      throw badRequest('EMPTY_PAYMENT_FILE', 'File thanh toán không chứa dữ liệu giao dịch hợp lệ');
    }

    let successCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    const results: any[] = [];

    const actorProfile = await this.prisma.employeeProfile.findUnique({
      where: { userId: actor.userId },
      select: { fullName: true },
    });
    const accountantDisplayName = actorProfile?.fullName ? `${actorProfile.fullName} (Kế toán)` : 'Kế toán';

    for (const item of items) {
      if (!item.requestId) continue;
      const cleanId = item.requestId.trim();

      let req = null;
      if (cleanId.length === 36) {
        req = await this.prisma.employeeRequest.findUnique({ where: { id: cleanId } });
      } else {
        const potentialRequests = await this.prisma.employeeRequest.findMany({
          where: {
            type: { in: [EmployeeRequestType.EXPENSE, EmployeeRequestType.ADVANCE, EmployeeRequestType.PURCHASE] },
          },
          take: 300,
          orderBy: { createdAt: 'desc' },
        });
        req = potentialRequests.find((r) => r.id.toLowerCase().startsWith(cleanId.toLowerCase())) || null;
      }

      if (!req) {
        failedCount++;
        results.push({ requestId: cleanId, status: 'FAILED', message: 'Không tìm thấy yêu cầu' });
        continue;
      }

      if (req.status === EmployeeRequestStatus.APPROVED) {
        skippedCount++;
        results.push({ requestId: req.id, status: 'SKIPPED', message: 'Đơn đã được thanh toán trước đó' });
        continue;
      }

      if (req.status === EmployeeRequestStatus.REJECTED) {
        skippedCount++;
        results.push({ requestId: req.id, status: 'SKIPPED', message: 'Đơn đã bị từ chối' });
        continue;
      }

      if (item.status === 'FAILED') {
        failedCount++;
        results.push({ requestId: req.id, status: 'FAILED', message: item.note || 'Thất bại theo kết quả ngân hàng' });
        continue;
      }

      const meta = (typeof req.attachmentMetadata === 'object' && req.attachmentMetadata !== null)
        ? { ...(req.attachmentMetadata as Record<string, any>) }
        : {};
      const existingSteps = Array.isArray(meta.approvalSteps) ? meta.approvalSteps : [];

      const newStep = {
        stage: 'DISBURSED',
        action: 'DISBURSED',
        actorId: actor.userId,
        actorName: accountantDisplayName,
        note: item.note || (item.bankRefCode ? `Đã thanh toán ngân hàng (Mã GD: ${item.bankRefCode})` : 'Đã thanh toán qua đẩy file tt'),
        bankRefCode: item.bankRefCode,
        at: new Date().toISOString(),
      };

      const updatedMeta = {
        ...meta,
        stage: 'DISBURSED',
        bankRefCode: item.bankRefCode,
        paymentImportedAt: new Date().toISOString(),
        approvalSteps: [...existingSteps, newStep],
      };

      await this.prisma.employeeRequest.update({
        where: { id: req.id },
        data: {
          status: EmployeeRequestStatus.APPROVED,
          decidedByUserId: actor.userId,
          decidedAt: new Date(),
          attachmentMetadata: updatedMeta as Prisma.InputJsonValue,
        },
      });

      // Gửi thông báo đến nhân viên
      await this.prisma.$transaction(async (tx) => {
        const notif = await this.notifications.createForUsers(tx, [req.userId], {
          type: NotificationType.SYSTEM,
          title: 'Đã thanh toán thành công',
          body: `Đơn "${req.title}" đã được thanh toán thành công qua ngân hàng.`,
          metadata: { requestId: req.id, bankRefCode: item.bankRefCode },
        });
        if (notif) this.notifications.emitCreated(notif);
      });

      successCount++;
      results.push({ requestId: req.id, status: 'SUCCESS', message: 'Thanh toán thành công' });
    }

    return {
      total: items.length,
      successCount,
      failedCount,
      skippedCount,
      results,
    };
  }
}

// Scoped employee requests regional access
