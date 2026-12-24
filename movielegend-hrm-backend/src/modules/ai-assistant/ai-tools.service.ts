import { Injectable } from '@nestjs/common';
import { FunctionDeclarationsTool, SchemaType } from '@google/generative-ai';
import {
  AttendanceStatus,
  EmployeeRequestStatus,
  EmployeeRequestType,
  LeaveRequestStatus,
  OvertimeRequestStatus,
  Prisma,
  TaskStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../database/prisma.service';
import { DepartmentScopeService } from '../phase2-policy/department-scope.service';
import { BusinessTimeService } from '../time/business-time.service';

export type AiScopeTier =
  | 'GLOBAL_ADMIN'
  | 'REGION_ADMIN'
  | 'GLOBAL_HR'
  | 'ACCOUNTANT'
  | 'LEADER'
  | 'EMPLOYEE';

export interface ResolvedAiScope {
  tier: AiScopeTier;
  tierLabel: string;
  actorUserCode: string | null;
  actorFullName: string | null;
  visibleDepartmentIds: string[] | null;
  isOwnOnly: boolean;
  canReadCompanyPayroll: boolean;
  canReadFinancialRequests: boolean;
  onlyAdvanceFinancial: boolean;
  canReadAuditLogs: boolean;
}

type BaseAiScope = Omit<ResolvedAiScope, 'actorUserCode' | 'actorFullName'>;

const FINANCIAL_REQUEST_TYPES: EmployeeRequestType[] = [
  EmployeeRequestType.ADVANCE,
  EmployeeRequestType.EXPENSE,
  EmployeeRequestType.PURCHASE,
];

@Injectable()
export class AiToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: DepartmentScopeService,
    private readonly businessTime: BusinessTimeService,
  ) {}

  async resolveActorScope(actor: AuthenticatedUser): Promise<ResolvedAiScope> {
    const [base, actorRecord] = await Promise.all([
      this.resolveBaseScope(actor),
      this.prisma.user.findUnique({
        where: { id: actor.userId },
        select: { userCode: true, profile: { select: { fullName: true } } },
      }).catch(() => null),
    ]);
    return {
      ...base,
      actorUserCode: actorRecord?.userCode ?? null,
      actorFullName: actorRecord?.profile?.fullName ?? null,
    };
  }

  private async resolveBaseScope(actor: AuthenticatedUser): Promise<BaseAiScope> {
    if (this.scope.isGlobalAdmin(actor)) {
      return {
        tier: 'GLOBAL_ADMIN',
        tierLabel: 'Admin toàn cục (xem toàn bộ dữ liệu hệ thống)',
        visibleDepartmentIds: null,
        isOwnOnly: false,
        canReadCompanyPayroll: true,
        canReadFinancialRequests: true,
        onlyAdvanceFinancial: false,
        canReadAuditLogs: true,
      };
    }

    if (this.scope.isAccountant(actor)) {
      const visibleDepartmentIds = await this.scope.getVisibleDepartmentIds(actor);
      const rolesUpper = (actor.roles || []).map((r) => r.toUpperCase());
      const hasApprove = (actor.permissions || []).includes('employee.request.approve');
      const isLead = rolesUpper.includes('ACCOUNTANT_LEAD') || rolesUpper.includes('CHIEF_ACCOUNTANT');
      const isPayrollOnly = rolesUpper.includes('ACCOUNTANT_PAYROLL') && !isLead && !hasApprove;

      return {
        tier: 'ACCOUNTANT',
        tierLabel: visibleDepartmentIds === null
          ? 'Kế toán toàn công ty'
          : 'Kế toán theo khu vực/miền',
        visibleDepartmentIds,
        isOwnOnly: false,
        canReadCompanyPayroll: true,
        canReadFinancialRequests: true,
        onlyAdvanceFinancial: isPayrollOnly,
        canReadAuditLogs: false,
      };
    }

    const isHr = await this.scope.isHrActorAsync(actor);
    if (this.scope.isRegionAdmin(actor) || actor.roles.includes('ADMIN')) {
      const visibleDepartmentIds = await this.scope.getVisibleDepartmentIds(actor);
      return {
        tier: 'REGION_ADMIN',
        tierLabel: 'Quản trị viên theo miền',
        visibleDepartmentIds: visibleDepartmentIds ?? [],
        isOwnOnly: false,
        canReadCompanyPayroll: (actor.permissions || []).includes('payroll.read_all'),
        canReadFinancialRequests: true,
        onlyAdvanceFinancial: false,
        canReadAuditLogs: false,
      };
    }

    if (isHr) {
      const visibleDepartmentIds = await this.scope.getVisibleDepartmentIds(actor);
      return {
        tier: 'GLOBAL_HR',
        tierLabel: visibleDepartmentIds === null ? 'Nhân sự (HR) toàn công ty' : 'Nhân sự (HR) theo miền',
        visibleDepartmentIds,
        isOwnOnly: false,
        canReadCompanyPayroll: (actor.permissions || []).includes('payroll.read_all'),
        canReadFinancialRequests: (actor.permissions || []).includes('employee.request.approve'),
        onlyAdvanceFinancial: false,
        canReadAuditLogs: false,
      };
    }

    const ledDeptIds = await this.scope.getLedDepartmentIds(actor);
    if (ledDeptIds.length > 0) {
      return {
        tier: 'LEADER',
        tierLabel: 'Trưởng bộ phận (chỉ xem dữ liệu phòng ban mình quản lý)',
        visibleDepartmentIds: ledDeptIds,
        isOwnOnly: false,
        canReadCompanyPayroll: false,
        canReadFinancialRequests: false,
        onlyAdvanceFinancial: false,
        canReadAuditLogs: false,
      };
    }

    return {
      tier: 'EMPLOYEE',
      tierLabel: 'Nhân viên (chỉ xem dữ liệu cá nhân và cơ cấu phòng ban công khai)',
      visibleDepartmentIds: [],
      isOwnOnly: true,
      canReadCompanyPayroll: false,
      canReadFinancialRequests: false,
      onlyAdvanceFinancial: false,
      canReadAuditLogs: false,
    };
  }

  getToolDeclarations(): FunctionDeclarationsTool[] {
    return [
      {
        functionDeclarations: [
          {
            name: 'getSystemOverview',
            description:
              'Lay tong quan nhanh trong pham vi quyen cua nguoi hoi: tong nhan su, phong ban, tinh hinh cham cong hom nay, don cho duyet, cong viec dang mo va bao cao ngay hom nay.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                date: {
                  type: SchemaType.STRING,
                  description: 'Ngay can thong ke dinh dang YYYY-MM-DD (mac dinh la hom nay gio VN).',
                },
              },
            },
          },
          {
            name: 'getAttendanceData',
            description:
              'Tra cuu du lieu cham cong: co mat, di muon, vang mat, quen check-out (MISSING), gio vao/ra chi tiet theo ngay hoac khoang ngay, phong ban, hoac ten/ma nhan vien.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                fromDate: { type: SchemaType.STRING, description: 'Tu ngay YYYY-MM-DD (mac dinh hom nay).' },
                toDate: { type: SchemaType.STRING, description: 'Den ngay YYYY-MM-DD (mac dinh bang fromDate).' },
                departmentSearch: { type: SchemaType.STRING, description: 'Ten hoac ma phong ban can loc (tuy chon).' },
                employeeSearch: { type: SchemaType.STRING, description: 'Ten hoac ma nhan vien NV... can loc (tuy chon).' },
                onlyLateOrMissing: {
                  type: SchemaType.BOOLEAN,
                  description: 'Chi lay cac ban ghi di muon hoac quen check-out (MISSING).',
                },
              },
            },
          },
          {
            name: 'getEmployeesAndDepartments',
            description:
              'Tra cuu danh sach nhan su, tim thong tin nhan vien (chuc vu, phong ban, trang thai thu viec/chinh thuc/nghi viec), hoac danh sach phong ban & truong phong.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                search: { type: SchemaType.STRING, description: 'Ten, ma NV, email hoac SDT nhan vien.' },
                departmentSearch: { type: SchemaType.STRING, description: 'Ten hoac ma phong ban.' },
                includeDepartments: { type: SchemaType.BOOLEAN, description: 'Co tra ve danh sach phong ban hay khong.' },
              },
            },
          },
          {
            name: 'getLeaveAndRequests',
            description:
              'Tra cuu don xin nghi phep (va so ngay phep con lai), don OT, don di muon/ve som/giai trinh cong, cong tac, tam ung luong, mua sam/thanh toan.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                category: {
                  type: SchemaType.STRING,
                  description: 'ALL, LEAVE, OVERTIME, LATE_EARLY, ATTENDANCE_FIX, FINANCIAL, OTHER',
                },
                status: {
                  type: SchemaType.STRING,
                  description: 'PENDING, APPROVED, REJECTED, CANCELLED, ALL',
                },
                fromDate: { type: SchemaType.STRING, description: 'Loc tu ngay YYYY-MM-DD.' },
                toDate: { type: SchemaType.STRING, description: 'Loc den ngay YYYY-MM-DD.' },
                employeeSearch: { type: SchemaType.STRING, description: 'Ten hoac ma nhan vien.' },
              },
            },
          },
          {
            name: 'getTasksAndDailyReports',
            description:
              'Tra cuu tien do cong viec (Task), task qua han, cong viec hang ngay (WorkTask) va bao cao cong viec cuoi ngay (DailyReport).',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                mode: { type: SchemaType.STRING, description: 'TASKS, DAILY_REPORTS, BOTH' },
                date: { type: SchemaType.STRING, description: 'Ngay bao cao YYYY-MM-DD (mac dinh hom nay).' },
                departmentSearch: { type: SchemaType.STRING, description: 'Ten hoac ma phong ban.' },
                employeeSearch: { type: SchemaType.STRING, description: 'Ten hoac ma nhan vien.' },
                onlyOverdueOrPending: { type: SchemaType.BOOLEAN, description: 'Chi loc task qua han hoac dang cho xu ly.' },
              },
            },
          },
          {
            name: 'getPayrollSummary',
            description:
              'Tra cuu ky luong, tong chi phi luong/thuong/khau tru hoac phieu luong ca nhan theo thang va nam.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                month: { type: SchemaType.INTEGER, description: 'Thang (1-12).' },
                year: { type: SchemaType.INTEGER, description: 'Nam (vi du 2026).' },
                employeeSearch: { type: SchemaType.STRING, description: 'Ten hoac ma nhan vien (tuy chon).' },
              },
            },
          },
          {
            name: 'getOperationsAndLiveSummary',
            description:
              'Tra cuu hop dong lao dong, tai san & su co tai san, doanh thu/phien TikTok Live, hoac nhat ky hoat dong he thong (AuditLog - chi Admin toan cuc).',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                area: { type: SchemaType.STRING, description: 'ALL, CONTRACTS, ASSETS, LIVE, AUDIT_LOGS' },
                fromDate: { type: SchemaType.STRING, description: 'Tu ngay YYYY-MM-DD.' },
                toDate: { type: SchemaType.STRING, description: 'Den ngay YYYY-MM-DD.' },
              },
            },
          },
        ],
      },
    ];
  }

  async executeToolCall(
    name: string,
    args: Record<string, any> | undefined,
    actor: AuthenticatedUser,
    resolvedScope?: ResolvedAiScope,
  ): Promise<Record<string, any>> {
    const scope = resolvedScope ?? (await this.resolveActorScope(actor));
    const safeArgs = args ?? {};

    switch (name) {
      case 'getSystemOverview':
        return this.getSystemOverview(safeArgs, actor, scope);
      case 'getAttendanceData':
        return this.getAttendanceData(safeArgs, actor, scope);
      case 'getEmployeesAndDepartments':
        return this.getEmployeesAndDepartments(safeArgs, actor, scope);
      case 'getLeaveAndRequests':
        return this.getLeaveAndRequests(safeArgs, actor, scope);
      case 'getTasksAndDailyReports':
        return this.getTasksAndDailyReports(safeArgs, actor, scope);
      case 'getPayrollSummary':
        return this.getPayrollSummary(safeArgs, actor, scope);
      case 'getOperationsAndLiveSummary':
        return this.getOperationsAndLiveSummary(safeArgs, actor, scope);
      default:
        return { error: `Unknown tool: ${name}` };
    }
  }

  private fmtVn(value: Date | null | undefined): string | null {
    if (!value) return null;
    return new Date(value.getTime() + 7 * 3_600_000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19);
  }

  private parseBusinessDate(dateStr?: string, fallbackStr?: string): Date {
    const valid = dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim()) ? dateStr.trim() : fallbackStr;
    return this.businessTime.startOfBusinessDate(valid || this.businessTime.businessDateString());
  }

  private deptScopeWhere(scope: ResolvedAiScope, departmentIdField = 'departmentId'): Record<string, any> {
    if (scope.visibleDepartmentIds === null) return {};
    return {
      [departmentIdField]: {
        in: scope.visibleDepartmentIds.length ? scope.visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'],
      },
    };
  }

  private userScopeWhere(actor: AuthenticatedUser, scope: ResolvedAiScope): Prisma.UserWhereInput {
    if (scope.isOwnOnly) {
      return { id: actor.userId };
    }
    if (scope.visibleDepartmentIds === null) {
      return { deletedAt: null, isActive: true };
    }
    return {
      deletedAt: null,
      isActive: true,
      departmentLinks: {
        some: {
          leftAt: null,
          departmentId: {
            in: scope.visibleDepartmentIds.length ? scope.visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'],
          },
        },
      },
    };
  }

  private async resolveMatchingDepartmentIds(departmentSearch: string | undefined, scope: ResolvedAiScope): Promise<string[] | undefined> {
    if (!departmentSearch || !departmentSearch.trim()) return undefined;
    const term = departmentSearch.trim();
    const depts = await this.prisma.department.findMany({
      where: {
        deletedAt: null,
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { code: { contains: term, mode: 'insensitive' } },
        ],
        ...(scope.visibleDepartmentIds !== null
          ? { id: { in: scope.visibleDepartmentIds.length ? scope.visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'] } }
          : {}),
      },
      select: { id: true },
    });
    return depts.map((d) => d.id);
  }

  private async getSystemOverview(
    args: Record<string, any>,
    actor: AuthenticatedUser,
    scope: ResolvedAiScope,
  ) {
    const todayStr = this.businessTime.businessDateString();
    const targetDateStr = args.date && /^\d{4}-\d{2}-\d{2}$/.test(String(args.date).trim())
      ? String(args.date).trim()
      : todayStr;
    const targetDate = this.parseBusinessDate(targetDateStr, todayStr);

    if (scope.isOwnOnly) {
      const [myAtt, myPendingLeaves, myPendingReqs, myOpenTasks, myReportToday, leaveBalances] = await Promise.all([
        this.prisma.attendanceRecord.findMany({
          where: { userId: actor.userId, workDate: targetDate },
          select: { checkInAt: true, checkOutAt: true, status: true, lateMinutes: true },
        }),
        this.prisma.leaveRequest.count({ where: { userId: actor.userId, status: LeaveRequestStatus.PENDING } }),
        this.prisma.employeeRequest.count({ where: { userId: actor.userId, status: EmployeeRequestStatus.PENDING } }),
        this.prisma.taskAssignment.count({
          where: { userId: actor.userId, status: { notIn: ['COMPLETED', 'CANCELLED', 'REJECTED'] } },
        }),
        this.prisma.dailyReport.findFirst({
          where: { userId: actor.userId, reportDate: targetDateStr },
          select: { status: true, selfRating: true },
        }),
        this.prisma.leaveBalance.findMany({
          where: { userId: actor.userId, year: Number(targetDateStr.slice(0, 4)) },
          include: { leaveType: { select: { name: true } } },
        }),
      ]);

      return {
        scopeTier: scope.tier,
        scopeNote: scope.tierLabel,
        date: targetDateStr,
        myAttendance: myAtt.map((a) => ({
          status: a.status,
          checkInVn: this.fmtVn(a.checkInAt),
          checkOutVn: this.fmtVn(a.checkOutAt),
          lateMinutes: a.lateMinutes ?? 0,
        })),
        myPendingLeavesCount: myPendingLeaves,
        myPendingEmployeeRequestsCount: myPendingReqs,
        myOpenTasksCount: myOpenTasks,
        myDailyReportToday: myReportToday,
        myLeaveBalances: leaveBalances.map((b) => ({
          type: b.leaveType.name,
          balanceDays: Number(b.balanceDays),
          usedDays: Number(b.usedDays),
          remainingDays: Math.max(0, Number(b.balanceDays) - Number(b.usedDays)),
        })),
      };
    }

    const userWhere = this.userScopeWhere(actor, scope);
    const attDeptWhere = this.deptScopeWhere(scope);
    const reqDeptWhere = this.deptScopeWhere(scope);
    const taskDeptWhere = scope.visibleDepartmentIds === null
      ? {}
      : {
          departmentContextId: {
            in: scope.visibleDepartmentIds.length ? scope.visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'],
          },
        };

    const empReqWhere: Prisma.EmployeeRequestWhereInput = {
      status: EmployeeRequestStatus.PENDING,
      ...reqDeptWhere,
      ...(scope.canReadFinancialRequests
        ? scope.onlyAdvanceFinancial
          ? { type: EmployeeRequestType.ADVANCE }
          : {}
        : { type: { notIn: FINANCIAL_REQUEST_TYPES } }),
    };

    const [
      activeUsersCount,
      departmentsCount,
      attendanceRecords,
      pendingLeavesCount,
      pendingOtsCount,
      pendingEmployeeReqsCount,
      openTasksCount,
      dailyReportsCount,
    ] = await Promise.all([
      this.prisma.user.count({ where: { ...userWhere, accountStatus: 'ACTIVE' } }),
      this.prisma.department.count({
        where: {
          deletedAt: null,
          isActive: true,
          ...(scope.visibleDepartmentIds !== null
            ? { id: { in: scope.visibleDepartmentIds.length ? scope.visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'] } }
            : {}),
        },
      }),
      this.prisma.attendanceRecord.findMany({
        where: {
          workDate: targetDate,
          user: { deletedAt: null, isActive: true },
          ...attDeptWhere,
        },
        select: { userId: true, status: true, lateMinutes: true, checkOutAt: true },
      }),
      this.prisma.leaveRequest.count({ where: { status: LeaveRequestStatus.PENDING, ...reqDeptWhere } }),
      this.prisma.overtimeRequest.count({ where: { status: OvertimeRequestStatus.PENDING, ...reqDeptWhere } }),
      this.prisma.employeeRequest.count({ where: empReqWhere }),
      this.prisma.task.count({
        where: {
          deletedAt: null,
          status: { notIn: [TaskStatus.COMPLETED, TaskStatus.CANCELLED, TaskStatus.REJECTED] },
          ...taskDeptWhere,
        },
      }),
      this.prisma.dailyReport.count({ where: { reportDate: targetDateStr, ...attDeptWhere } }),
    ]);

    const distinctPresentUsers = new Set(attendanceRecords.map((r) => r.userId)).size;
    const lateCount = attendanceRecords.filter((r) => (r.lateMinutes ?? 0) > 0).length;
    const stillCheckedInCount = attendanceRecords.filter((r) => r.status === AttendanceStatus.CHECKED_IN && !r.checkOutAt).length;
    const missingCheckoutCount = attendanceRecords.filter((r) => r.status === AttendanceStatus.MISSING).length;

    return {
      scopeTier: scope.tier,
      scopeNote: scope.tierLabel,
      date: targetDateStr,
      activeEmployees: activeUsersCount,
      departmentsCount,
      attendance: {
        presentEmployees: distinctPresentUsers,
        absentEmployees: Math.max(0, activeUsersCount - distinctPresentUsers),
        totalRecords: attendanceRecords.length,
        lateRecords: lateCount,
        currentlyWorking: stillCheckedInCount,
        missingCheckoutRecords: missingCheckoutCount,
      },
      pendingApprovals: {
        leaves: pendingLeavesCount,
        overtime: pendingOtsCount,
        employeeRequests: pendingEmployeeReqsCount,
      },
      openTasksCount,
      dailyReportsSubmitted: dailyReportsCount,
    };
  }

  private async getAttendanceData(
    args: Record<string, any>,
    actor: AuthenticatedUser,
    scope: ResolvedAiScope,
  ) {
    const todayStr = this.businessTime.businessDateString();
    const fromDate = this.parseBusinessDate(args.fromDate, todayStr);
    const toDate = this.parseBusinessDate(args.toDate, args.fromDate || todayStr);

    const matchedDeptIds = scope.isOwnOnly
      ? undefined
      : await this.resolveMatchingDepartmentIds(args.departmentSearch, scope);

    if (matchedDeptIds && matchedDeptIds.length === 0) {
      return { scopeTier: scope.tier, totalRecords: 0, records: [], note: 'Không tìm thấy phòng ban khớp hoặc bạn không có quyền xem phòng ban này.' };
    }

    const empTerm = !scope.isOwnOnly && args.employeeSearch ? String(args.employeeSearch).trim() : '';

    const where: Prisma.AttendanceRecordWhereInput = {
      workDate: { gte: fromDate, lte: toDate },
      user: {
        deletedAt: null,
        isActive: true,
        ...(empTerm
          ? {
              OR: [
                { userCode: { contains: empTerm, mode: 'insensitive' } },
                { profile: { fullName: { contains: empTerm, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      ...(scope.isOwnOnly
        ? { userId: actor.userId }
        : matchedDeptIds
          ? { departmentId: { in: matchedDeptIds } }
          : this.deptScopeWhere(scope)),
      ...(args.onlyLateOrMissing
        ? {
            OR: [
              { lateMinutes: { gt: 0 } },
              { status: AttendanceStatus.MISSING },
            ],
          }
        : {}),
    };

    const records = await this.prisma.attendanceRecord.findMany({
      where,
      include: {
        user: { select: { userCode: true, profile: { select: { fullName: true } } } },
        department: { select: { name: true, code: true } },
        shiftAssignment: { include: { shift: { select: { name: true, startTime: true, endTime: true } } } },
      },
      orderBy: [{ workDate: 'desc' }, { checkInAt: 'desc' }],
      take: 50,
    });

    const summary = {
      totalFetched: records.length,
      checkedIn: records.filter((r) => r.status === AttendanceStatus.CHECKED_IN).length,
      checkedOut: records.filter((r) => r.status === AttendanceStatus.CHECKED_OUT).length,
      missingCheckout: records.filter((r) => r.status === AttendanceStatus.MISSING).length,
      lateCount: records.filter((r) => (r.lateMinutes ?? 0) > 0).length,
    };

    return {
      scopeTier: scope.tier,
      fromDate: fromDate.toISOString().slice(0, 10),
      toDate: toDate.toISOString().slice(0, 10),
      summary,
      records: records.slice(0, 25).map((r) => ({
        workDate: r.workDate.toISOString().slice(0, 10),
        userCode: r.user.userCode,
        fullName: r.user.profile?.fullName ?? null,
        department: r.department.name,
        shift: r.shiftAssignment?.shift
          ? `${r.shiftAssignment.shift.name} (${r.shiftAssignment.shift.startTime}-${r.shiftAssignment.shift.endTime})`
          : r.isUnplannedOt
            ? 'Không có ca / OT'
            : null,
        checkInVn: this.fmtVn(r.checkInAt),
        checkOutVn: this.fmtVn(r.checkOutAt),
        status: r.status,
        lateMinutes: r.lateMinutes ?? 0,
        notes: r.notes ?? null,
      })),
    };
  }

  private async getEmployeesAndDepartments(
    args: Record<string, any>,
    actor: AuthenticatedUser,
    scope: ResolvedAiScope,
  ) {
    const deptTerm = args.departmentSearch ? String(args.departmentSearch).trim() : '';
    const searchTerm = args.search ? String(args.search).trim() : '';

    let departments: any[] = [];
    if (args.includeDepartments !== false) {
      departments = await this.prisma.department.findMany({
        where: {
          deletedAt: null,
          isActive: true,
          ...(deptTerm
            ? {
                OR: [
                  { name: { contains: deptTerm, mode: 'insensitive' } },
                  { code: { contains: deptTerm, mode: 'insensitive' } },
                ],
              }
            : {}),
          ...(!scope.isOwnOnly && scope.visibleDepartmentIds !== null
            ? { id: { in: scope.visibleDepartmentIds.length ? scope.visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'] } }
            : {}),
        },
        include: {
          leader: { select: { userCode: true, profile: { select: { fullName: true } } } },
          branch: { select: { name: true, region: { select: { name: true } } } },
          _count: { select: { members: { where: { leftAt: null } } } },
        },
        orderBy: { name: 'asc' },
        take: 40,
      });
    }

    if (scope.isOwnOnly && searchTerm) {
      const me = await this.prisma.user.findUnique({
        where: { id: actor.userId },
        select: {
          userCode: true,
          email: true,
          phone: true,
          accountStatus: true,
          profile: { select: { fullName: true, employmentStatus: true, joinDate: true, position: { select: { name: true } } } },
          departmentLinks: { where: { leftAt: null }, include: { department: { select: { name: true } } } },
        },
      });
      return {
        scopeTier: scope.tier,
        restrictedNote: 'Với vai trò Nhân viên, bạn chỉ được xem hồ sơ của chính mình và danh sách phòng ban công khai.',
        me,
        departments: departments.map((d) => ({
          code: d.code,
          name: d.name,
          branch: d.branch?.name ?? null,
          region: d.branch?.region?.name ?? null,
          leader: d.leader?.profile?.fullName ?? null,
          memberCount: d._count.members,
        })),
      };
    }

    const matchedDeptIds = deptTerm ? await this.resolveMatchingDepartmentIds(deptTerm, scope) : undefined;
    const baseUserWhere = this.userScopeWhere(actor, scope);
    const whereUser: Prisma.UserWhereInput = {
      ...baseUserWhere,
      ...(matchedDeptIds ? { departmentLinks: { some: { leftAt: null, departmentId: { in: matchedDeptIds } } } } : {}),
      ...(searchTerm
        ? {
            OR: [
              { userCode: { contains: searchTerm, mode: 'insensitive' } },
              { email: { contains: searchTerm, mode: 'insensitive' } },
              { phone: { contains: searchTerm, mode: 'insensitive' } },
              { profile: { fullName: { contains: searchTerm, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [totalUsers, users] = await Promise.all([
      this.prisma.user.count({ where: whereUser }),
      this.prisma.user.findMany({
        where: whereUser,
        select: {
          userCode: true,
          email: true,
          phone: true,
          accountStatus: true,
          lastActiveAt: true,
          profile: {
            select: {
              fullName: true,
              employmentStatus: true,
              joinDate: true,
              position: { select: { name: true } },
            },
          },
          departmentLinks: {
            where: { leftAt: null },
            orderBy: [{ isPrimary: 'desc' }],
            include: { department: { select: { name: true } } },
          },
          roles: { include: { role: { select: { code: true } } } },
        },
        orderBy: { userCode: 'asc' },
        take: 25,
      }),
    ]);

    return {
      scopeTier: scope.tier,
      totalMatchedEmployees: totalUsers,
      employees: users.map((u) => ({
        userCode: u.userCode,
        fullName: u.profile?.fullName ?? null,
        department: u.departmentLinks.map((dl) => dl.department.name).join(', '),
        position: u.profile?.position?.name ?? null,
        employmentStatus: u.profile?.employmentStatus ?? null,
        accountStatus: u.accountStatus,
        roles: u.roles.map((r) => r.role.code),
        lastActiveVn: this.fmtVn(u.lastActiveAt),
      })),
      departments: departments.map((d) => ({
        code: d.code,
        name: d.name,
        branch: d.branch?.name ?? null,
        region: d.branch?.region?.name ?? null,
        leader: d.leader?.profile?.fullName ?? null,
        memberCount: d._count.members,
      })),
    };
  }

  private async getLeaveAndRequests(
    args: Record<string, any>,
    actor: AuthenticatedUser,
    scope: ResolvedAiScope,
  ) {
    const category = String(args.category || 'ALL').toUpperCase();
    const statusArg = args.status ? String(args.status).toUpperCase() : 'ALL';
    const empTerm = !scope.isOwnOnly && args.employeeSearch ? String(args.employeeSearch).trim() : '';

    const dateRange = this.businessTime.inclusiveDateRange(args.fromDate, args.toDate);
    const userFilter: Prisma.UserWhereInput | undefined = empTerm
      ? {
          OR: [
            { userCode: { contains: empTerm, mode: 'insensitive' } },
            { profile: { fullName: { contains: empTerm, mode: 'insensitive' } } },
          ],
        }
      : undefined;

    const ownerOrDept = scope.isOwnOnly ? { userId: actor.userId } : this.deptScopeWhere(scope);

    let leaves: any[] = [];
    if (category === 'ALL' || category === 'LEAVE') {
      leaves = await this.prisma.leaveRequest.findMany({
        where: {
          ...ownerOrDept,
          ...(statusArg !== 'ALL' ? { status: statusArg as LeaveRequestStatus } : {}),
          ...(dateRange ? { startDate: dateRange } : {}),
          ...(userFilter ? { user: userFilter } : {}),
        },
        include: {
          user: { select: { userCode: true, profile: { select: { fullName: true } } } },
          department: { select: { name: true } },
          leaveType: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      });
    }

    let overtimes: any[] = [];
    if (category === 'ALL' || category === 'OVERTIME') {
      overtimes = await this.prisma.overtimeRequest.findMany({
        where: {
          ...ownerOrDept,
          ...(statusArg !== 'ALL' ? { status: statusArg as OvertimeRequestStatus } : {}),
          ...(dateRange ? { workDate: dateRange } : {}),
          ...(userFilter ? { user: userFilter } : {}),
        },
        include: {
          user: { select: { userCode: true, profile: { select: { fullName: true } } } },
          department: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      });
    }

    let employeeRequests: any[] = [];
    let financialRestricted = false;
    if (category !== 'LEAVE' && category !== 'OVERTIME') {
      let allowedTypesFilter: Prisma.EmployeeRequestWhereInput = {};
      if (category === 'FINANCIAL') {
        if (!scope.canReadFinancialRequests && !scope.isOwnOnly) {
          // Leader can only view own financial requests
          financialRestricted = true;
        } else if (scope.onlyAdvanceFinancial) {
          allowedTypesFilter = { type: EmployeeRequestType.ADVANCE };
        } else {
          allowedTypesFilter = { type: { in: FINANCIAL_REQUEST_TYPES } };
        }
      } else if (category === 'LATE_EARLY') {
        allowedTypesFilter = { type: { in: [EmployeeRequestType.LATE_ARRIVAL, EmployeeRequestType.EARLY_LEAVE] } };
      } else if (category === 'ATTENDANCE_FIX') {
        allowedTypesFilter = { type: EmployeeRequestType.ATTENDANCE_ADJUSTMENT };
      } else if (category === 'OTHER') {
        allowedTypesFilter = {
          type: {
            in: [
              EmployeeRequestType.BUSINESS_TRIP,
              EmployeeRequestType.EQUIPMENT,
              EmployeeRequestType.SHIFT_REGISTRATION,
              EmployeeRequestType.SHIFT_SWAP,
              EmployeeRequestType.OTHER,
            ],
          },
        };
      } else if (!scope.canReadFinancialRequests && !scope.isOwnOnly) {
        allowedTypesFilter = { type: { notIn: FINANCIAL_REQUEST_TYPES } };
      } else if (scope.onlyAdvanceFinancial) {
        allowedTypesFilter = {
          type: { notIn: [EmployeeRequestType.EXPENSE, EmployeeRequestType.PURCHASE] },
        };
      }

      employeeRequests = await this.prisma.employeeRequest.findMany({
        where: {
          ...(financialRestricted ? { userId: actor.userId } : ownerOrDept),
          ...allowedTypesFilter,
          ...(statusArg !== 'ALL' ? { status: statusArg as EmployeeRequestStatus } : {}),
          ...(userFilter && !financialRestricted ? { user: userFilter } : {}),
        },
        include: {
          user: { select: { userCode: true, profile: { select: { fullName: true } } } },
          department: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
      });
    }

    return {
      scopeTier: scope.tier,
      financialRestrictedNote: financialRestricted
        ? 'Bạn không có quyền xem đơn tài chính (tạm ứng/thanh toán/mua sắm) của người khác; chỉ hiển thị đơn của bạn.'
        : null,
      leaves: leaves.map((l) => ({
        userCode: l.user.userCode,
        fullName: l.user.profile?.fullName ?? null,
        department: l.department.name,
        leaveType: l.leaveType.name,
        startDate: l.startDate.toISOString().slice(0, 10),
        endDate: l.endDate.toISOString().slice(0, 10),
        totalDays: Number(l.totalDays),
        status: l.status,
        reason: l.reason,
      })),
      overtimeRequests: overtimes.map((o) => ({
        userCode: o.user.userCode,
        fullName: o.user.profile?.fullName ?? null,
        department: o.department.name,
        workDate: o.workDate.toISOString().slice(0, 10),
        status: o.status,
        reason: o.reason,
      })),
      employeeRequests: employeeRequests.map((r) => ({
        type: r.type,
        status: r.status,
        title: r.title,
        amount: r.amount !== null ? Number(r.amount) : null,
        userCode: r.user.userCode,
        fullName: r.user.profile?.fullName ?? null,
        department: r.department.name,
        createdAtVn: this.fmtVn(r.createdAt),
      })),
    };
  }

  private async getTasksAndDailyReports(
    args: Record<string, any>,
    actor: AuthenticatedUser,
    scope: ResolvedAiScope,
  ) {
    const mode = String(args.mode || 'BOTH').toUpperCase();
    const todayStr = this.businessTime.businessDateString();
    const reportDateStr = args.date && /^\d{4}-\d{2}-\d{2}$/.test(String(args.date).trim())
      ? String(args.date).trim()
      : todayStr;
    const matchedDeptIds = scope.isOwnOnly
      ? undefined
      : await this.resolveMatchingDepartmentIds(args.departmentSearch, scope);
    const empTerm = !scope.isOwnOnly && args.employeeSearch ? String(args.employeeSearch).trim() : '';

    let tasks: any[] = [];
    if (mode === 'TASKS' || mode === 'BOTH') {
      const now = new Date();
      tasks = await this.prisma.task.findMany({
        where: {
          deletedAt: null,
          ...(scope.isOwnOnly
            ? { assignments: { some: { userId: actor.userId } } }
            : matchedDeptIds
              ? { departmentContextId: { in: matchedDeptIds } }
              : scope.visibleDepartmentIds !== null
                ? {
                    departmentContextId: {
                      in: scope.visibleDepartmentIds.length ? scope.visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'],
                    },
                  }
                : {}),
          ...(args.onlyOverdueOrPending
            ? {
                status: { notIn: [TaskStatus.COMPLETED, TaskStatus.CANCELLED, TaskStatus.REJECTED] },
              }
            : {}),
          ...(empTerm
            ? {
                assignments: {
                  some: {
                    user: {
                      OR: [
                        { userCode: { contains: empTerm, mode: 'insensitive' } },
                        { profile: { fullName: { contains: empTerm, mode: 'insensitive' } } },
                      ],
                    },
                  },
                },
              }
            : {}),
        },
        include: {
          departmentContext: { select: { name: true } },
          assignments: {
            include: { user: { select: { userCode: true, profile: { select: { fullName: true } } } } },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      });
      tasks = tasks.map((t) => ({
        taskCode: t.taskCode,
        title: t.title,
        priority: t.priority,
        status: t.status,
        isOverdue: Boolean(t.dueAt && t.dueAt < now && !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(t.status)),
        dueAtVn: this.fmtVn(t.dueAt),
        department: t.departmentContext?.name ?? null,
        assignees: t.assignments.map((a: any) => `${a.user.profile?.fullName || a.user.userCode} (${a.progressPercent}%)`),
      }));
    }

    let dailyReports: any[] = [];
    if (mode === 'DAILY_REPORTS' || mode === 'BOTH') {
      const reports = await this.prisma.dailyReport.findMany({
        where: {
          reportDate: reportDateStr,
          ...(scope.isOwnOnly
            ? { userId: actor.userId }
            : matchedDeptIds
              ? { departmentId: { in: matchedDeptIds } }
              : this.deptScopeWhere(scope)),
          ...(empTerm
            ? {
                user: {
                  OR: [
                    { userCode: { contains: empTerm, mode: 'insensitive' } },
                    { profile: { fullName: { contains: empTerm, mode: 'insensitive' } } },
                  ],
                },
              }
            : {}),
        },
        include: {
          user: { select: { userCode: true, profile: { select: { fullName: true } } } },
          department: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      });
      dailyReports = reports.map((r) => ({
        reportDate: r.reportDate,
        userCode: r.user.userCode,
        fullName: r.user.profile?.fullName ?? null,
        department: r.department.name,
        status: r.status,
        selfRating: r.selfRating,
        adminRating: r.adminRating,
        obstacles: r.obstacles,
      }));
    }

    return {
      scopeTier: scope.tier,
      reportDate: reportDateStr,
      tasks,
      dailyReports,
    };
  }

  private async getPayrollSummary(
    args: Record<string, any>,
    actor: AuthenticatedUser,
    scope: ResolvedAiScope,
  ) {
    const todayStr = this.businessTime.businessDateString();
    const month = args.month ? Number(args.month) : Number(todayStr.slice(5, 7));
    const year = args.year ? Number(args.year) : Number(todayStr.slice(0, 4));
    const empTerm = args.employeeSearch ? String(args.employeeSearch).trim() : '';

    if (!scope.canReadCompanyPayroll) {
      if (empTerm) {
        return {
          scopeTier: scope.tier,
          restricted: true,
          message: 'Bạn không có quyền xem bảng lương của nhân sự khác. Bạn chỉ có thể hỏi về phiếu lương của chính mình.',
        };
      }
      const myPayrolls = await this.prisma.payroll.findMany({
        where: { userId: actor.userId, period: { month, year } },
        include: { period: { select: { periodCode: true, month: true, year: true, status: true } } },
        take: 5,
      });
      return {
        scopeTier: scope.tier,
        month,
        year,
        onlyPersonalPayroll: true,
        payrolls: myPayrolls.map((p) => ({
          periodCode: p.period.periodCode,
          status: p.status,
          actualWorkingDays: Number(p.actualWorkingDays),
          grossSalary: Number(p.grossSalary),
          netSalary: Number(p.netSalary),
          bonusAmount: Number(p.bonusAmount),
          deductionAmount: Number(p.deductionAmount),
        })),
      };
    }

    const userFilter = this.userScopeWhere(actor, scope);
    const items = await this.prisma.payroll.findMany({
      where: {
        period: { month, year },
        user: {
          ...userFilter,
          ...(empTerm
            ? {
                OR: [
                  { userCode: { contains: empTerm, mode: 'insensitive' } },
                  { profile: { fullName: { contains: empTerm, mode: 'insensitive' } } },
                ],
              }
            : {}),
        },
      },
      include: {
        period: { select: { periodCode: true, status: true } },
        user: { select: { userCode: true, profile: { select: { fullName: true } } } },
      },
      take: 50,
    });

    const totalGross = items.reduce((acc, i) => acc + Number(i.grossSalary), 0);
    const totalNet = items.reduce((acc, i) => acc + Number(i.netSalary), 0);
    const totalBonus = items.reduce((acc, i) => acc + Number(i.bonusAmount), 0);

    return {
      scopeTier: scope.tier,
      month,
      year,
      totalPayrolls: items.length,
      totalGrossSalary: totalGross,
      totalNetSalary: totalNet,
      totalBonusAmount: totalBonus,
      samplePayrolls: items.slice(0, 15).map((p) => ({
        userCode: p.user.userCode,
        fullName: p.user.profile?.fullName ?? null,
        status: p.status,
        actualWorkingDays: Number(p.actualWorkingDays),
        grossSalary: Number(p.grossSalary),
        netSalary: Number(p.netSalary),
      })),
    };
  }

  private async getOperationsAndLiveSummary(
    args: Record<string, any>,
    actor: AuthenticatedUser,
    scope: ResolvedAiScope,
  ) {
    const area = String(args.area || 'ALL').toUpperCase();
    const todayStr = this.businessTime.businessDateString();
    const fromDate = this.parseBusinessDate(args.fromDate, todayStr);
    const toDateEnd = new Date(this.parseBusinessDate(args.toDate, args.fromDate || todayStr).getTime() + 86_399_999);

    const result: Record<string, any> = { scopeTier: scope.tier };

    if (area === 'ALL' || area === 'CONTRACTS') {
      const canSeeAllContracts =
        scope.tier === 'GLOBAL_ADMIN' ||
        scope.tier === 'GLOBAL_HR' ||
        scope.tier === 'REGION_ADMIN' ||
        (actor.permissions || []).includes('contract.read_all');
      const contracts = await this.prisma.employeeContract.findMany({
        where: canSeeAllContracts
          ? scope.visibleDepartmentIds !== null
            ? { user: this.userScopeWhere(actor, scope) }
            : {}
          : { userId: actor.userId },
        include: { user: { select: { userCode: true, profile: { select: { fullName: true } } } } },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      });
      result.contracts = {
        totalFetched: contracts.length,
        items: contracts.slice(0, 15).map((c) => ({
          contractCode: c.contractCode,
          title: c.title,
          status: c.status,
          userCode: c.user.userCode,
          fullName: c.user.profile?.fullName ?? null,
          startDate: c.startDate.toISOString().slice(0, 10),
          endDate: c.endDate ? c.endDate.toISOString().slice(0, 10) : null,
        })),
      };
    }

    if (area === 'ALL' || area === 'ASSETS') {
      if (scope.isOwnOnly) {
        const myAssets = await this.prisma.assetAssignment.findMany({
          where: { assignedToUserId: actor.userId, returnedAt: null },
          include: { asset: { select: { assetCode: true, name: true, conditionStatus: true } } },
          take: 20,
        });
        result.assets = {
          onlyPersonalAssets: true,
          items: myAssets.map((a) => a.asset),
        };
      } else {
        const [assetCounts, openIncidents] = await Promise.all([
          this.prisma.asset.groupBy({
            by: ['assetStatus'],
            where: { deletedAt: null, ...this.deptScopeWhere(scope) },
            _count: { _all: true },
          }),
          this.prisma.assetIncidentReport.findMany({
            where: { status: 'OPEN', asset: this.deptScopeWhere(scope) },
            include: { asset: { select: { assetCode: true, name: true } } },
            take: 10,
          }),
        ]);
        result.assets = {
          byStatus: assetCounts.map((c) => ({ status: c.assetStatus, count: c._count._all })),
          openIncidents: openIncidents.map((i) => ({
            assetCode: i.asset.assetCode,
            assetName: i.asset.name,
            type: i.incidentType,
            description: i.description,
          })),
        };
      }
    }

    if (area === 'ALL' || area === 'LIVE') {
      const liveWhere: Prisma.TikTokLiveSessionWhereInput = {
        startTime: { gte: fromDate, lte: toDateEnd },
        ...(scope.isOwnOnly ? { streamerId: actor.userId } : this.deptScopeWhere(scope)),
      };
      const sessions = await this.prisma.tikTokLiveSession.findMany({
        where: liveWhere,
        orderBy: { startTime: 'desc' },
        take: 20,
      });
      result.liveSessions = {
        count: sessions.length,
        totalGmv: sessions.reduce((acc, s) => acc + Number(s.totalGmv), 0),
        totalOrders: sessions.reduce((acc, s) => acc + s.totalOrders, 0),
        recent: sessions.slice(0, 10).map((s) => ({
          title: s.sessionTitle,
          totalGmv: Number(s.totalGmv),
          totalOrders: s.totalOrders,
          startVn: this.fmtVn(s.startTime),
        })),
      };
    }

    if (area === 'AUDIT_LOGS' || (area === 'ALL' && scope.canReadAuditLogs)) {
      if (!scope.canReadAuditLogs) {
        result.auditLogs = {
          restricted: true,
          message: 'Nhật ký hệ thống (AuditLog) chỉ dành cho Admin toàn cục.',
        };
      } else {
        const logs = await this.prisma.auditLog.findMany({
          orderBy: { createdAt: 'desc' },
          include: { actor: { select: { userCode: true, profile: { select: { fullName: true } } } } },
          take: 20,
        });
        result.auditLogs = logs.map((l) => ({
          action: l.action,
          entityType: l.entityType,
          actor: l.actor ? `${l.actor.userCode} - ${l.actor.profile?.fullName || ''}` : 'System',
          timeVn: this.fmtVn(l.createdAt),
        }));
      }
    }

    return result;
  }
}
