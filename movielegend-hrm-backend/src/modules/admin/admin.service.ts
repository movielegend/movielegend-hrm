import { Injectable } from '@nestjs/common';
import { AccountStatus, ApprovalStatus, EmploymentStatus, Prisma, RoleScopeType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { badRequest, forbidden, notFound } from '../../common/utils/error.util';
import { PrismaService } from '../../database/prisma.service';
import { DepartmentScopeService } from '../phase2-policy/department-scope.service';
import { AssignRoleDto } from './dto/role-assignment.dto';
import { CreateUserDto } from './dto/create-user.dto';
import { LeaderAssignmentDto } from './dto/leader-assignment.dto';
import { AccountantAssignmentDto, AccountantRoleType } from './dto/accountant-assignment.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserQueryDto } from './dto/user-query.dto';
import {
  GrantVaultPointsDto,
  BulkGrantVaultPointsDto,
  GrantProjectPackageDto,
  BulkGrantProjectPackageDto,
  GrantVaultType,
  WithdrawVaultPointsDto,
  AdminApproveWithdrawalDto,
  AccountantConfirmWithdrawalDto,
  RejectWithdrawalDto,
  WithdrawalQueryDto,
} from './dto/grant-vault-points.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '@prisma/client';
import { RealtimeEventsService } from '../realtime/realtime-events.service';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly realtimeEvents: RealtimeEventsService,
    private readonly scope: DepartmentScopeService,
  ) {}

  assignRole(dto: AssignRoleDto, actor: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const [user, role] = await Promise.all([
        tx.user.findUnique({ where: { id: dto.userId } }),
        tx.role.findUnique({ where: { id: dto.roleId } }),
      ]);
      if (!user) throw notFound('USER_NOT_FOUND', 'Không tìm thấy user');
      if (!role) throw notFound('ROLE_NOT_FOUND', 'Không tìm thấy role');

      // BUG-08 FIX: Only Global Admin can assign the ADMIN role
      if (role.code === 'ADMIN' && !this.scope.isGlobalAdmin(actor)) {
        throw forbidden('FORBIDDEN_ROLE_ASSIGN', 'Chỉ Admin cấp cao nhất mới có quyền gán vai trò Quản trị viên');
      }

      // Region Admin: can only assign roles to users within their region
      if (this.scope.isRegionAdmin(actor)) {
        await this.scope.assertUserInScope(actor, dto.userId);
      }

      const existing = await tx.userRole.findFirst({
        where: {
          userId: dto.userId,
          roleId: dto.roleId,
          scopeType: dto.scopeType || RoleScopeType.GLOBAL,
          scopeId: dto.scopeId || null,
        },
      });

      let assignment;
      if (existing) {
        assignment = existing;
      } else {
        assignment = await tx.userRole.create({
          data: {
            userId: dto.userId,
            roleId: dto.roleId,
            scopeType: dto.scopeType || RoleScopeType.GLOBAL,
            scopeId: dto.scopeId || null,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.role.assign',
          entityType: 'UserRole',
          entityId: assignment.id,
          metadata: { roleId: dto.roleId, scopeType: dto.scopeType, scopeId: dto.scopeId },
        },
      });
      return assignment;
    });
  }

  async revokeRole(id: string, actor: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const existingAssignment = await tx.userRole.findUnique({ where: { id }, include: { role: true } });
      if (!existingAssignment) throw notFound('ASSIGNMENT_NOT_FOUND', 'Không tìm thấy phân quyền này');

      // BUG-08 FIX: Only Global Admin can revoke the ADMIN role
      if (existingAssignment.role.code === 'ADMIN' && !this.scope.isGlobalAdmin(actor)) {
        throw forbidden('FORBIDDEN_ROLE_REVOKE', 'Chỉ Admin cấp cao nhất mới có quyền thu hồi vai trò Quản trị viên');
      }

      // Region Admin: can only revoke roles from users within their region
      if (this.scope.isRegionAdmin(actor)) {
        await this.scope.assertUserInScope(actor, existingAssignment.userId);
      }

      const assignment = await tx.userRole.delete({ where: { id } }).catch(() => null);
      if (!assignment) throw notFound('ASSIGNMENT_NOT_FOUND', 'Không tìm thấy phân quyền này');
      
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.role.revoke',
          entityType: 'UserRole',
          entityId: id,
          metadata: { userId: assignment.userId, roleId: assignment.roleId },
        },
      });
      return { revoked: true };
    });
  }

  async createUser(dto: CreateUserDto, actor: AuthenticatedUser) {
    // BUG-09 FIX: Region Admin can only create users in departments within their region
    if (dto.departmentId && this.scope.isRegionAdmin(actor)) {
      await this.scope.assertDepartmentAccessAsync(actor, dto.departmentId);
    }

    return this.prisma.$transaction(async (tx) => {
      const existingUser = await tx.user.findFirst({
        where: { OR: [{ phone: dto.phone }, ...(dto.email ? [{ email: dto.email }] : [])] },
      });
      if (existingUser) {
        throw badRequest('USER_EXISTS', 'Số điện thoại hoặc email đã được sử dụng');
      }

      const rows = await tx.$queryRaw<Array<{ nextval: bigint }>>`SELECT nextval('user_code_seq')`;
      const userCode = `NV${rows[0].nextval.toString().padStart(6, '0')}`;
      const passwordHash = await bcrypt.hash(dto.password, 12);

      const user = await tx.user.create({
        data: {
          userCode,
          phone: dto.phone,
          email: dto.email,
          passwordHash,
          accountStatus: AccountStatus.ACTIVE,
          approvalStatus: ApprovalStatus.APPROVED,
          isActive: true,
          profile: {
            create: {
              fullName: dto.fullName,
              idCardNumber: `TMP-${Date.now()}`,
              employmentStatus: EmploymentStatus.OFFICIAL,
              positionId: dto.positionId,
              joinDate: new Date(),
            },
          },
        },
      });

      if (dto.departmentId) {
        await tx.departmentMember.create({
          data: {
            departmentId: dto.departmentId,
            userId: user.id,
            isPrimary: true,
            positionId: dto.positionId,
          },
        });
      }

      const employeeRole = await tx.role.findUnique({ where: { code: 'EMPLOYEE' } });
      if (employeeRole) {
        await tx.userRole.create({
          data: {
            userId: user.id,
            roleId: employeeRole.id,
            scopeType: RoleScopeType.GLOBAL,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.user.create',
          entityType: 'User',
          entityId: user.id,
        },
      });

      const department = dto.departmentId
        ? await tx.department.findUnique({ where: { id: dto.departmentId } })
        : null;
      const actorProfile = await tx.employeeProfile.findUnique({ where: { userId: actor.userId } });
      const actorName = actorProfile?.fullName || 'Quản trị viên';

      // Thông báo biến động nhân sự: Nhân viên mới tới Kế toán
      await this.notifications.notifyAccountantsOnHrEvent(tx, {
        eventType: 'NEW_EMPLOYEE',
        employeeName: dto.fullName,
        userCode,
        departmentName: department?.name,
        performedByName: actorName,
      });
      
      const { passwordHash: _hash, ...safeUser } = user;
      return safeUser;
    });
  }

  assignLeader(dto: LeaderAssignmentDto, actor: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const [user, department, leaderRole, hrRole] = await Promise.all([
        tx.user.findUnique({ where: { id: dto.userId } }),
        tx.department.findFirst({
          where: { id: dto.departmentId, deletedAt: null, isActive: true },
          include: {
            branch: {
              select: {
                regionId: true,
                region: { select: { id: true, code: true } },
              },
            },
          },
        }),
        tx.role.findUnique({ where: { code: 'LEADER' } }),
        tx.role.findUnique({ where: { code: 'HR' } }),
      ]);
      if (!user || user.accountStatus !== AccountStatus.ACTIVE || !user.isActive) {
        throw badRequest('USER_NOT_ACTIVE', 'User chưa active');
      }
      if (!department) throw notFound('DEPARTMENT_NOT_FOUND', 'Không tìm thấy phòng ban');
      if (!leaderRole) throw notFound('ROLE_NOT_FOUND', 'Không tìm thấy role LEADER');

      const isHrDept = 
        department.code?.toUpperCase() === 'HCNS' || 
        department.code?.toUpperCase() === 'HR' || 
        department.name?.toLowerCase().includes('nhân sự') || 
        department.name?.toLowerCase().includes('human resources');

      const isAccountingDept = 
        department.code?.toUpperCase() === 'KT' || 
        department.code?.toUpperCase() === 'ACCOUNTING' || 
        department.name?.toLowerCase().includes('kế toán');

      const assignment = await tx.userRole.upsert({
        where: {
          userId_roleId_scopeType_scopeId: {
            userId: dto.userId,
            roleId: leaderRole.id,
            scopeType: RoleScopeType.DEPARTMENT,
            scopeId: dto.departmentId,
          },
        },
        create: {
          userId: dto.userId,
          roleId: leaderRole.id,
          scopeType: RoleScopeType.DEPARTMENT,
          scopeId: dto.departmentId,
        },
        update: {},
      });

      // Tự động gán quyền HR nếu là Phòng Nhân sự (Miền Bắc -> GLOBAL, vùng khác -> REGION)
      const deptRegion = department.branch?.region;
      const isNorthOrGlobal = !deptRegion || deptRegion.code === 'MIEN_BAC';
      const targetHrScopeType = isNorthOrGlobal ? RoleScopeType.GLOBAL : RoleScopeType.REGION;
      const targetHrScopeId = isNorthOrGlobal ? null : deptRegion.id;

      if (isHrDept && hrRole) {
        const existingHrRole = await tx.userRole.findFirst({
          where: {
            userId: dto.userId,
            roleId: hrRole.id,
            scopeType: targetHrScopeType,
            scopeId: targetHrScopeId,
          },
        });
        if (!existingHrRole) {
          await tx.userRole.create({
            data: {
              userId: dto.userId,
              roleId: hrRole.id,
              scopeType: targetHrScopeType,
              scopeId: targetHrScopeId,
            },
          });
        }
      }

      // Tự động gán vai trò Kế toán trưởng nếu là Phòng Kế toán (Leader phòng Kế toán auto == Kế toán trưởng)
      if (isAccountingDept) {
        const accLeadRole = await tx.role.upsert({
          where: { code: 'ACCOUNTANT_LEAD' },
          create: { code: 'ACCOUNTANT_LEAD', name: 'Kế toán trưởng', description: 'Kế toán trưởng - Toàn quyền quản trị tài chính, phê duyệt lương, thưởng và chi tiêu', isSystem: true },
          update: { name: 'Kế toán trưởng' }
        });
        const accBaseRole = await tx.role.upsert({
          where: { code: 'ACCOUNTANT' },
          create: { code: 'ACCOUNTANT', name: 'Kế toán', description: 'Vai trò Kế toán chung hệ thống', isSystem: true },
          update: { name: 'Kế toán' }
        });

        for (const r of [accBaseRole, accLeadRole]) {
          const exists = await tx.userRole.findFirst({
            where: { userId: dto.userId, roleId: r.id, scopeType: RoleScopeType.GLOBAL }
          });
          if (!exists) {
            await tx.userRole.create({
              data: { userId: dto.userId, roleId: r.id, scopeType: RoleScopeType.GLOBAL }
            });
          }
        }

        let posLead = await tx.position.findUnique({ where: { code: 'POS_ACCOUNTANT_LEAD' } });
        if (!posLead) {
          posLead = await tx.position.create({
            data: {
              code: 'POS_ACCOUNTANT_LEAD',
              name: 'Kế toán trưởng',
              departmentId: dto.departmentId,
              isActive: true
            }
          });
        }
        await tx.employeeProfile.updateMany({
          where: { userId: dto.userId },
          data: { positionId: posLead.id }
        });
        await tx.departmentMember.updateMany({
          where: { userId: dto.userId },
          data: { positionId: posLead.id }
        });
      }

      if (dto.primary ?? true) {
        // Nếu có Trưởng phòng cũ khác với người mới, gỡ vai trò Leader & HR / Accountant Lead của Trưởng phòng cũ
        if (department.leaderUserId && department.leaderUserId !== dto.userId) {
          await tx.userRole.deleteMany({
            where: {
              userId: department.leaderUserId,
              roleId: leaderRole.id,
              scopeType: RoleScopeType.DEPARTMENT,
              scopeId: dto.departmentId,
            }
          });

          if (isHrDept && hrRole) {
            await tx.userRole.deleteMany({
              where: {
                userId: department.leaderUserId,
                roleId: hrRole.id,
                OR: [
                  { scopeType: RoleScopeType.GLOBAL },
                  ...(deptRegion ? [{ scopeType: RoleScopeType.REGION, scopeId: deptRegion.id }] : []),
                ],
              },
            });
          }

          if (isAccountingDept) {
            const accLeadRole = await tx.role.findUnique({ where: { code: 'ACCOUNTANT_LEAD' } });
            if (accLeadRole) {
              await tx.userRole.deleteMany({
                where: {
                  userId: department.leaderUserId,
                  roleId: accLeadRole.id,
                  scopeType: RoleScopeType.GLOBAL
                }
              });
            }
          }
        }

        await tx.department.update({
          where: { id: dto.departmentId },
          data: { leaderUserId: dto.userId },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.leader.assign',
          entityType: 'UserRole',
          entityId: assignment.id,
          metadata: { departmentId: dto.departmentId, isHrDept, isAccountingDept },
        },
      });

      const bodyMsg = isHrDept
        ? `Bạn vừa được bổ nhiệm làm Trưởng phòng Nhân sự và tự động cấp quyền Quản trị HR toàn công ty.`
        : isAccountingDept
        ? `Bạn vừa được bổ nhiệm làm Trưởng phòng Kế toán kiêm Kế toán trưởng hệ thống.`
        : `Bạn vừa được bổ nhiệm làm quản lý chi nhánh/phòng ban ${department.name || ''}.`;

      const notif = await this.notifications.createForUsers(tx as any, [dto.userId], {
        type: 'SYSTEM' as NotificationType,
        title: 'Bổ nhiệm quản lý',
        body: bodyMsg,
      });
      if (notif) this.notifications.emitCreated(notif);

      this.realtimeEvents.emitToRoom('company', 'department:updated', { departmentId: dto.departmentId });

      return assignment;
    });
  }

  async revokeLeader(id: string, actor: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const assignment = await tx.userRole.delete({ where: { id } });
      if (assignment.scopeId) {
        const dept = await tx.department.findUnique({
          where: { id: assignment.scopeId },
          include: { branch: { select: { regionId: true } } },
        });
        const isHrDept = 
          dept?.code?.toUpperCase() === 'HCNS' || 
          dept?.code?.toUpperCase() === 'HR' || 
          dept?.name?.toLowerCase().includes('nhân sự');

        const isAccountingDept = 
          dept?.code?.toUpperCase() === 'KT' || 
          dept?.code?.toUpperCase() === 'ACCOUNTING' || 
          dept?.name?.toLowerCase().includes('kế toán');

        if (isHrDept) {
          const hrRole = await tx.role.findUnique({ where: { code: 'HR' } });
          if (hrRole) {
            await tx.userRole.deleteMany({
              where: {
                userId: assignment.userId,
                roleId: hrRole.id,
                OR: [
                  { scopeType: RoleScopeType.GLOBAL },
                  ...(dept?.branch?.regionId ? [{ scopeType: RoleScopeType.REGION, scopeId: dept.branch.regionId }] : []),
                ],
              },
            });
          }
        }

        if (isAccountingDept) {
          const accLeadRole = await tx.role.findUnique({ where: { code: 'ACCOUNTANT_LEAD' } });
          if (accLeadRole) {
            await tx.userRole.deleteMany({
              where: { userId: assignment.userId, roleId: accLeadRole.id, scopeType: RoleScopeType.GLOBAL }
            });
          }
        }

        await tx.department.updateMany({
          where: { id: assignment.scopeId, leaderUserId: assignment.userId },
          data: { leaderUserId: null },
        });
      }
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.leader.revoke',
          entityType: 'UserRole',
          entityId: id,
          metadata: { userId: assignment.userId, departmentId: assignment.scopeId },
        },
      });

      if (assignment.scopeId) {
        const department = await tx.department.findUnique({ where: { id: assignment.scopeId } });
        const notif = await this.notifications.createForUsers(tx as any, [assignment.userId], {
          type: 'SYSTEM' as NotificationType,
          title: 'Thu hồi chức vụ',
          body: `Bạn đã được rút khỏi vai trò quản lý chi nhánh/phòng ban ${department?.name || ''}.`,
        });
        if (notif) this.notifications.emitCreated(notif);
        this.realtimeEvents.emitToRoom('company', 'department:updated', { departmentId: assignment.scopeId });
      }

      return { revoked: true };
    });
  }

  async assignAccountant(dto: AccountantAssignmentDto, actor: AuthenticatedUser) {
    const isActorAdmin = actor.roles?.some(r => ['ADMIN', 'SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(r.toUpperCase()));
    const isActorLeader = isActorAdmin || actor.roles?.some(r => ['LEADER', 'DEPARTMENT_HEAD', 'MANAGER', 'ACCOUNTANT_LEAD'].includes(r.toUpperCase()));

    if (!isActorLeader) {
      throw forbidden('FORBIDDEN', 'Bạn không có quyền bổ nhiệm chức năng kế toán');
    }

    if (dto.accountantRole === 'ACCOUNTANT_LEAD' && !isActorAdmin) {
      throw forbidden('FORBIDDEN', 'Chỉ Quản trị viên hệ thống (Admin) mới có quyền bổ nhiệm vị trí Kế toán trưởng');
    }

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: dto.userId },
        include: { profile: true }
      });
      if (!user || user.accountStatus !== AccountStatus.ACTIVE || !user.isActive) {
        throw badRequest('USER_NOT_ACTIVE', 'Nhân sự không tồn tại hoặc tài khoản chưa kích hoạt');
      }

      // 1. Ensure all accountant roles exist in DB
      const allAccountantRoleConfigs = [
        { code: 'ACCOUNTANT', name: 'Kế toán', description: 'Vai trò Kế toán chung hệ thống' },
        { code: 'ACCOUNTANT_LEAD', name: 'Kế toán trưởng', description: 'Kế toán trưởng - Toàn quyền quản trị tài chính, phê duyệt lương, thưởng và chi tiêu' },
        { code: 'ACCOUNTANT_PAYROLL', name: 'Kế toán lương', description: 'Kế toán lương - Chuyên trách tính lương, phụ cấp, bảo hiểm, thưởng phạt và báo cáo OT' },
        { code: 'ACCOUNTANT_TAX', name: 'Kế toán thuế', description: 'Kế toán thuế - Chuyên trách báo cáo thuế, hóa đơn chứng từ và hợp đồng lao động' },
        { code: 'ACCOUNTANT_GENERAL', name: 'Kế toán viên', description: 'Kế toán viên - Thực hiện các nghiệp vụ thanh toán chi trả và giải ngân tiền thưởng' },
        { code: 'ACCOUNTANT_WAREHOUSE', name: 'Kế toán kho', description: 'Kế toán kho - Chuyên trách kiểm kê, đối soát nhập xuất tồn kho và tài sản' },
      ];

      for (const r of allAccountantRoleConfigs) {
        await tx.role.upsert({
          where: { code: r.code },
          create: { code: r.code, name: r.name, description: r.description, isSystem: true },
          update: { name: r.name, description: r.description }
        });
      }

      // Check if target user currently has ACCOUNTANT_LEAD role
      const currentRoles = await tx.userRole.findMany({
        where: { userId: dto.userId },
        include: { role: true }
      });
      const isTargetCurrentlyLead = currentRoles.some(r => r.role.code === 'ACCOUNTANT_LEAD');
      if (isTargetCurrentlyLead && !isActorAdmin) {
        throw forbidden('FORBIDDEN', 'Chỉ Quản trị viên hệ thống (Admin) mới có quyền thay đổi chức vụ hoặc giáng chức người đang giữ vị trí Kế toán trưởng');
      }

      const rolesInDb = await tx.role.findMany({
        where: { code: { in: allAccountantRoleConfigs.map(r => r.code) } }
      });
      const roleMap = new Map(rolesInDb.map(r => [r.code, r]));

      const targetSubRole = roleMap.get(dto.accountantRole);
      if (!targetSubRole) {
        throw notFound('ROLE_NOT_FOUND', `Không tìm thấy vai trò ${dto.accountantRole}`);
      }

      if (dto.accountantRole === AccountantRoleType.ACCOUNTANT_WAREHOUSE) {
        const warehouseAccountantPermissionCodes = [
          'warehouse.read',
          'stock.read',
          'material.read',
          'material_issue.read',
          'inventory_check.read',
          'inventory_check.create',
          'inventory_check.submit',
          'asset.read',
          'asset.incident.read',
          'report.asset.read',
        ];
        const warehousePerms = await tx.permission.findMany({
          where: { code: { in: warehouseAccountantPermissionCodes } },
          select: { id: true },
        });
        if (warehousePerms.length > 0) {
          await tx.rolePermission.createMany({
            data: warehousePerms.map((p) => ({
              roleId: targetSubRole.id,
              permissionId: p.id,
            })),
            skipDuplicates: true,
          });
        }
      }

      const baseAccountantRole = roleMap.get('ACCOUNTANT');

      // 2. Remove previous accountant sub-roles from the user
      const accountantRoleIds = rolesInDb.map(r => r.id);
      await tx.userRole.deleteMany({
        where: {
          userId: dto.userId,
          roleId: { in: accountantRoleIds }
        }
      });

      // 3. Assign base ACCOUNTANT role (Global)
      if (baseAccountantRole) {
        await tx.userRole.create({
          data: {
            userId: dto.userId,
            roleId: baseAccountantRole.id,
            scopeType: RoleScopeType.GLOBAL,
            scopeId: null,
          }
        });
      }

      // 4. Assign target sub-role (Global)
      const subRoleAssignment = await tx.userRole.create({
        data: {
          userId: dto.userId,
          roleId: targetSubRole.id,
          scopeType: RoleScopeType.GLOBAL,
          scopeId: null,
        }
      });

      // 5. Update Position
      const positionMap: Record<string, { code: string; name: string }> = {
        ACCOUNTANT_LEAD: { code: 'POS_ACCOUNTANT_LEAD', name: 'Kế toán trưởng' },
        ACCOUNTANT_PAYROLL: { code: 'POS_ACCOUNTANT_PAYROLL', name: 'Kế toán lương' },
        ACCOUNTANT_TAX: { code: 'POS_ACCOUNTANT_TAX', name: 'Kế toán thuế' },
        ACCOUNTANT_GENERAL: { code: 'POS_ACCOUNTANT_GENERAL', name: 'Kế toán viên' },
        ACCOUNTANT_WAREHOUSE: { code: 'POS_ACCOUNTANT_WAREHOUSE', name: 'Kế toán kho' },
      };

      const roleTitles: Record<string, string> = {
        ACCOUNTANT_LEAD: 'Kế toán trưởng',
        ACCOUNTANT_PAYROLL: 'Kế toán lương',
        ACCOUNTANT_TAX: 'Kế toán thuế',
        ACCOUNTANT_GENERAL: 'Kế toán viên',
        ACCOUNTANT_WAREHOUSE: 'Kế toán kho',
      };
      const titleName = roleTitles[dto.accountantRole] || 'Kế toán';

      let accountingDept = null;
      if (dto.departmentId) {
        accountingDept = await tx.department.findUnique({ where: { id: dto.departmentId } });
      }
      if (!accountingDept) {
        accountingDept = await tx.department.findFirst({
          where: { name: { contains: 'KẾ TOÁN', mode: 'insensitive' }, deletedAt: null }
        });
      }

      const targetPosInfo = positionMap[dto.accountantRole];
      if (targetPosInfo) {
        let posInDb = await tx.position.findUnique({ where: { code: targetPosInfo.code } });
        if (!posInDb) {
          posInDb = await tx.position.create({
            data: {
              code: targetPosInfo.code,
              name: targetPosInfo.name,
              departmentId: accountingDept?.id || null,
              isActive: true,
            }
          });
        }

        if (user.profile) {
          await tx.employeeProfile.update({
            where: { id: user.profile.id },
            data: { positionId: posInDb.id }
          });
        }

        await tx.departmentMember.updateMany({
          where: { userId: dto.userId },
          data: { positionId: posInDb.id }
        });
      }

      // 6. Handle ACCOUNTANT_LEAD specifics
      if (dto.accountantRole === 'ACCOUNTANT_LEAD' && accountingDept) {
        const leaderRole = await tx.role.findUnique({ where: { code: 'LEADER' } });
        if (leaderRole) {
          // Remove previous leader role if different user
          if (accountingDept.leaderUserId && accountingDept.leaderUserId !== dto.userId) {
            await tx.userRole.deleteMany({
              where: {
                userId: accountingDept.leaderUserId,
                roleId: leaderRole.id,
                scopeType: RoleScopeType.DEPARTMENT,
                scopeId: accountingDept.id,
              }
            });
          }

          // Assign LEADER role to new leader
          const existingLeaderRole = await tx.userRole.findFirst({
            where: {
              userId: dto.userId,
              roleId: leaderRole.id,
              scopeType: RoleScopeType.DEPARTMENT,
              scopeId: accountingDept.id,
            }
          });
          if (!existingLeaderRole) {
            await tx.userRole.create({
              data: {
                userId: dto.userId,
                roleId: leaderRole.id,
                scopeType: RoleScopeType.DEPARTMENT,
                scopeId: accountingDept.id,
              }
            });
          }

          await tx.department.update({
            where: { id: accountingDept.id },
            data: { leaderUserId: dto.userId }
          });
        }
      } else if (dto.accountantRole !== 'ACCOUNTANT_LEAD' && isTargetCurrentlyLead && accountingDept) {
        // If user was previously accountant lead and is now reassigned to another role by Admin, remove leader status from accounting dept
        if (accountingDept.leaderUserId === dto.userId) {
          await tx.department.update({
            where: { id: accountingDept.id },
            data: { leaderUserId: null }
          });
          const leaderRole = await tx.role.findUnique({ where: { code: 'LEADER' } });
          if (leaderRole) {
            await tx.userRole.deleteMany({
              where: {
                userId: dto.userId,
                roleId: leaderRole.id,
                scopeType: RoleScopeType.DEPARTMENT,
                scopeId: accountingDept.id,
              }
            });
          }
        }
      }

      // 7. Audit Log
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.accountant.assign',
          entityType: 'UserRole',
          entityId: subRoleAssignment.id,
          metadata: {
            userId: dto.userId,
            accountantRole: dto.accountantRole,
            title: titleName,
            departmentId: accountingDept?.id || null
          }
        }
      });

      // 8. Notification
      const notif = await this.notifications.createForUsers(tx as any, [dto.userId], {
        type: 'SYSTEM' as NotificationType,
        title: 'Bổ nhiệm chức vụ Kế toán',
        body: `Bạn vừa được bổ nhiệm làm ${titleName} phòng Kế toán.`,
      });
      if (notif) this.notifications.emitCreated(notif);

      if (accountingDept) {
        this.realtimeEvents.emitToRoom('company', 'department:updated', { departmentId: accountingDept.id });
      }

      return {
        success: true,
        accountantRole: dto.accountantRole,
        title: titleName,
        user: { id: user.id, userCode: user.userCode, fullName: user.profile?.fullName }
      };
    });
  }

  async revokeAccountant(userId: string, actor: AuthenticatedUser) {
    const isActorAdmin = actor.roles?.some(r => ['ADMIN', 'SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(r.toUpperCase()));
    const isActorLeader = isActorAdmin || actor.roles?.some(r => ['LEADER', 'DEPARTMENT_HEAD', 'MANAGER', 'ACCOUNTANT_LEAD'].includes(r.toUpperCase()));

    if (!isActorLeader) {
      throw forbidden('FORBIDDEN', 'Bạn không có quyền thu hồi chức vụ kế toán');
    }

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, include: { profile: true } });
      if (!user) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');

      // Check if target user has ACCOUNTANT_LEAD role
      const targetRoles = await tx.userRole.findMany({
        where: { userId },
        include: { role: true }
      });
      const isTargetLead = targetRoles.some(r => r.role.code === 'ACCOUNTANT_LEAD');
      if (isTargetLead && !isActorAdmin) {
        throw forbidden('FORBIDDEN', 'Chỉ Quản trị viên hệ thống (Admin) mới có quyền thu hồi chức vụ Kế toán trưởng');
      }

      const accountantRoles = await tx.role.findMany({
        where: { code: { in: ['ACCOUNTANT', 'ACCOUNTANT_LEAD', 'ACCOUNTANT_PAYROLL', 'ACCOUNTANT_TAX', 'ACCOUNTANT_GENERAL', 'ACCOUNTANT_WAREHOUSE'] } }
      });
      const accountantRoleIds = accountantRoles.map(r => r.id);

      await tx.userRole.deleteMany({
        where: {
          userId,
          roleId: { in: accountantRoleIds }
        }
      });

      // Gán lại vai trò Kế toán viên (nhân viên thường phòng kế toán)
      const baseRole = accountantRoles.find(r => r.code === 'ACCOUNTANT');
      const genRole = accountantRoles.find(r => r.code === 'ACCOUNTANT_GENERAL');
      for (const r of [baseRole, genRole]) {
        if (r) {
          await tx.userRole.create({
            data: { userId, roleId: r.id, scopeType: RoleScopeType.GLOBAL }
          });
        }
      }

      // Cập nhật position về Kế toán viên
      let posGen = await tx.position.findUnique({ where: { code: 'POS_ACCOUNTANT_GENERAL' } });
      if (!posGen) {
        posGen = await tx.position.create({
          data: { code: 'POS_ACCOUNTANT_GENERAL', name: 'Kế toán viên', isActive: true }
        });
      }
      if (user.profile) {
        await tx.employeeProfile.update({
          where: { id: user.profile.id },
          data: { positionId: posGen.id }
        });
      }
      await tx.departmentMember.updateMany({
        where: { userId },
        data: { positionId: posGen.id }
      });

      // Check if user was leader of accounting dept
      const leaderRole = await tx.role.findUnique({ where: { code: 'LEADER' } });
      const ledDepts = await tx.department.findMany({
        where: { leaderUserId: userId, name: { contains: 'KẾ TOÁN', mode: 'insensitive' } }
      });

      for (const d of ledDepts) {
        await tx.department.update({
          where: { id: d.id },
          data: { leaderUserId: null }
        });
        if (leaderRole) {
          await tx.userRole.deleteMany({
            where: { userId, roleId: leaderRole.id, scopeType: RoleScopeType.DEPARTMENT, scopeId: d.id }
          });
        }
      }

      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.accountant.revoke',
          entityType: 'UserRole',
          entityId: userId,
          metadata: { userId }
        }
      });

      const notif = await this.notifications.createForUsers(tx as any, [userId], {
        type: 'SYSTEM' as NotificationType,
        title: 'Cập nhật chức vụ Kế toán',
        body: 'Chức vụ Kế toán chuyên trách của bạn đã được thu hồi, bạn trở về vị trí Kế toán viên.',
      });
      if (notif) this.notifications.emitCreated(notif);

      return { revoked: true };
    });
  }

  async findUsers(query: UserQueryDto, actor: AuthenticatedUser) {
    // BUG-01 FIX: Region Admin only sees users in departments within their region
    const visibleDepts = await this.scope.getVisibleDepartmentIds(actor);

    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(query.accountStatus ? { accountStatus: query.accountStatus } : {}),
      ...(query.approvalStatus ? { approvalStatus: query.approvalStatus } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.search
        ? {
            OR: [
              { phone: { contains: query.search, mode: 'insensitive' } },
              { userCode: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { profile: { fullName: { contains: query.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
      ...(query.role ? { roles: { some: { role: { code: query.role } } } } : {}),
      ...(query.departmentId
        ? {
            departmentLinks: {
              some: {
                departmentId: visibleDepts !== null
                  ? (visibleDepts.includes(query.departmentId) ? query.departmentId : '00000000-0000-0000-0000-000000000000')
                  : query.departmentId,
                leftAt: null,
              },
            },
          }
        : visibleDepts !== null
        ? { departmentLinks: { some: { departmentId: { in: visibleDepts.length > 0 ? visibleDepts : ['00000000-0000-0000-0000-000000000000'] }, leftAt: null } } }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include: {
          profile: true,
          roles: { include: { role: true } },
          departmentLinks: { 
            where: { leftAt: null },
            include: { department: true, position: true } 
          },
          retentionVaults: {
            include: { milestones: { orderBy: { quarter: 'asc' } } },
            orderBy: { year: 'desc' },
          },
        },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.user.count({ where }),
    ]);
    const mappedItems = items.map(({ passwordHash: _passwordHash, ...user }) => user);
    if (!query.accountStatus && !query.approvalStatus) {
      mappedItems.sort((a, b) => {
        const aPending = a.accountStatus === 'PENDING' || a.approvalStatus === 'PENDING';
        const bPending = b.accountStatus === 'PENDING' || b.approvalStatus === 'PENDING';
        if (aPending && !bPending) return -1;
        if (!aPending && bPending) return 1;
        return 0;
      });
    }

    return {
      items: mappedItems,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async findUser(id: string, actor: AuthenticatedUser) {
    // BUG-02 FIX: Region Admin can only view users within their region
    await this.scope.assertUserInScope(actor, id);

    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        profile: true,
        roles: { include: { role: true } },
        departmentLinks: { 
          where: { leftAt: null },
          include: { department: true, position: true } 
        },
        retentionVaults: {
          include: { milestones: { orderBy: { quarter: 'asc' } } },
          orderBy: { year: 'desc' },
        },
      },
    });
    if (!user) throw notFound('USER_NOT_FOUND', 'Không tìm thấy user');
    const { passwordHash: _passwordHash, ...safeUser } = user;
    return safeUser;
  }

  async updateUser(id: string, dto: UpdateUserDto, actor: AuthenticatedUser) {
    // BUG-10 FIX: Region Admin can only update users within their region
    await this.scope.assertUserInScope(actor, id);

    // Region Admin: validate destination department is within their scope
    if (dto.departmentId && this.scope.isRegionAdmin(actor)) {
      await this.scope.assertDepartmentAccessAsync(actor, dto.departmentId);
    }

    if (dto.isRewardVaultEnabled !== undefined && !this.scope.isGlobalAdmin(actor)) {
      if (this.scope.isRegionAdmin(actor)) {
        await this.scope.assertUserInScope(actor, id);
      } else {
        throw forbidden('FORBIDDEN_GLOBAL_ADMIN', 'Chỉ Super Admin hoặc Admin Miền mới có quyền bật/tắt Ví Thưởng Tết cho nhân viên');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const prevUser = await tx.user.findUnique({
        where: { id },
        include: {
          profile: true,
          departmentLinks: { where: { leftAt: null }, include: { department: true } },
        },
      });

      // Bảo vệ thông tin cá nhân: Admin / người cấp cao không được phép sửa Họ tên, SĐT, Email của nhân sự khác
      const canEditPersonalInfo = actor.userId === id;

      const user = await tx.user.update({
        where: { id },
        data: {
          ...(canEditPersonalInfo && dto.phone ? { phone: dto.phone } : {}),
          ...(canEditPersonalInfo && dto.email !== undefined ? { email: dto.email } : {}),
          accountStatus: dto.accountStatus,
          isActive: dto.isActive,
          isRewardVaultEnabled: dto.isRewardVaultEnabled !== undefined ? dto.isRewardVaultEnabled : undefined,
          profile: (canEditPersonalInfo && dto.fullName) || dto.positionId || dto.joinDate !== undefined || dto.employmentType !== undefined
            ? {
                update: {
                  ...(canEditPersonalInfo && dto.fullName ? { fullName: dto.fullName } : {}),
                  ...(dto.positionId !== undefined ? { positionId: dto.positionId } : {}),
                  ...(dto.joinDate !== undefined ? { joinDate: dto.joinDate ? new Date(dto.joinDate) : null } : {}),
                  ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
                },
              }
            : undefined,
        },
        include: { profile: true },
      });

      if (dto.joinDate) {
        await tx.departmentMember.updateMany({
          where: { userId: id, leftAt: null },
          data: { joinedAt: new Date(dto.joinDate) },
        });
      }
      if (dto.departmentId) {
        // Clear previous active memberships from other departments
        const oldMemberships = await tx.departmentMember.findMany({
          where: { userId: id, leftAt: null, departmentId: { not: dto.departmentId } }
        });

        if (oldMemberships.length > 0) {
          const oldDepartmentIds = oldMemberships.map(m => m.departmentId);

          // Mark old memberships as left
          await tx.departmentMember.updateMany({
            where: { userId: id, leftAt: null, departmentId: { not: dto.departmentId } },
            data: { leftAt: new Date(), isPrimary: false },
          });

          // Revoke leader status in old departments if applicable
          const leaderRole = await tx.role.findUnique({ where: { code: 'LEADER' } });
          if (leaderRole) {
            await tx.userRole.deleteMany({
              where: { userId: id, roleId: leaderRole.id, scopeId: { in: oldDepartmentIds } },
            });
          }

          const oldDepts = await tx.department.findMany({ where: { id: { in: oldDepartmentIds } } });
          const wasHrLeader = oldDepts.some(dept => 
            dept.code?.toUpperCase() === 'HCNS' || 
            dept.code?.toUpperCase() === 'HR' || 
            dept.name?.toLowerCase().includes('nhân sự')
          );
          
          if (wasHrLeader) {
            const hrRole = await tx.role.findUnique({ where: { code: 'HR' } });
            if (hrRole) {
              await tx.userRole.deleteMany({
                where: { userId: id, roleId: hrRole.id, scopeType: RoleScopeType.GLOBAL },
              });
            }
          }

          // Nullify leaderUserId in the Department records
          await tx.department.updateMany({
            where: { id: { in: oldDepartmentIds }, leaderUserId: id },
            data: { leaderUserId: null },
          });

          // Emit real-time events for old departments
          for (const deptId of oldDepartmentIds) {
            this.realtimeEvents.emitToRoom('company', 'department:updated', { departmentId: deptId });
          }
        }

        await tx.departmentMember.upsert({
          where: { departmentId_userId: { departmentId: dto.departmentId, userId: id } },
          create: { departmentId: dto.departmentId, userId: id, positionId: dto.positionId, isPrimary: true },
          update: { leftAt: null, positionId: dto.positionId, isPrimary: true },
        });
      }

      // Giữ nguyên quyền khi tạm khóa hoặc vô hiệu hóa tài khoản

      if (dto.isRewardVaultEnabled !== undefined) {
        this.realtimeEvents.emitToUser(id, 'vault:status_updated', {
          userId: id,
          isEnabled: dto.isRewardVaultEnabled,
        });
        this.realtimeEvents.emitToRoom('company', 'vault:status_updated', {
          userId: id,
          isEnabled: dto.isRewardVaultEnabled,
        });
      }

      // Thông báo biến động nhân sự cho Kế toán
      const actorProfile = await tx.employeeProfile.findUnique({ where: { userId: actor.userId } });
      const actorName = actorProfile?.fullName || 'Quản trị viên';
      const activeDept = await tx.departmentMember.findFirst({
        where: { userId: id, leftAt: null },
        include: { department: true },
      });
      const deptName = activeDept?.department?.name || prevUser?.departmentLinks?.[0]?.department?.name;
      const empName = user.profile?.fullName || prevUser?.profile?.fullName || user.userCode;

      const oldStatus = prevUser?.accountStatus;
      const newStatus = dto.accountStatus ?? prevUser?.accountStatus;
      const oldActive = prevUser?.isActive;
      const newActive = dto.isActive !== undefined ? dto.isActive : prevUser?.isActive;

      if (newStatus === AccountStatus.RESIGNED || newStatus === AccountStatus.TERMINATED) {
        if (oldStatus !== newStatus) {
          await this.notifications.notifyAccountantsOnHrEvent(tx, {
            eventType: 'RESIGNED_EMPLOYEE',
            employeeName: empName,
            userCode: user.userCode,
            departmentName: deptName,
            performedByName: actorName,
          });
        }
      } else if (newStatus === AccountStatus.SUSPENDED || (newActive === false && oldActive !== false)) {
        if (oldStatus !== AccountStatus.SUSPENDED || oldActive !== false) {
          await this.notifications.notifyAccountantsOnHrEvent(tx, {
            eventType: 'SUSPENDED_EMPLOYEE',
            employeeName: empName,
            userCode: user.userCode,
            departmentName: deptName,
            performedByName: actorName,
          });
        }
      } else if (newStatus === AccountStatus.ACTIVE && newActive === true) {
        if (oldStatus === AccountStatus.SUSPENDED || oldActive === false) {
          await this.notifications.notifyAccountantsOnHrEvent(tx, {
            eventType: 'ACTIVATED_EMPLOYEE',
            employeeName: empName,
            userCode: user.userCode,
            departmentName: deptName,
            performedByName: actorName,
          });
        }
      }

      const { passwordHash: _passwordHash, ...safeUser } = user;
      return safeUser;
    });
  }

  async deleteUser(id: string, actor: AuthenticatedUser) {
    // BUG-11 FIX: Region Admin can only delete users within their region
    await this.scope.assertUserInScope(actor, id);

    const user = await this.prisma.user.findUnique({ where: { id }, include: { profile: true } });
    if (!user) throw notFound('USER_NOT_FOUND', 'Người dùng không tồn tại');

    return this.prisma.$transaction(async (tx) => {
      const deletedSuffix = `_del_${Date.now()}`;

      const deletedUser = await tx.user.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          isActive: false,
          accountStatus: AccountStatus.SUSPENDED,
          phone: `${user.phone}${deletedSuffix}`,
          userCode: `${user.userCode}${deletedSuffix}`,
          ...(user.email ? { email: `${user.email}${deletedSuffix}` } : {}),
        },
      });

      if (user.profile) {
        await tx.employeeProfile.update({
          where: { userId: id },
          data: {
            idCardNumber: `${user.profile.idCardNumber}${deletedSuffix}`,
          },
        });
      }

      await tx.departmentMember.updateMany({
        where: { userId: id, leftAt: null },
        data: { leftAt: new Date() },
      });

      const leaderRole = await tx.role.findUnique({ where: { code: 'LEADER' } });
      if (leaderRole) {
        await tx.userRole.deleteMany({
          where: { userId: id, roleId: leaderRole.id },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.user.delete',
          entityType: 'User',
          entityId: id,
        },
      });

      const actorProfile = await tx.employeeProfile.findUnique({ where: { userId: actor.userId } });
      const actorName = actorProfile?.fullName || 'Quản trị viên';
      await this.notifications.notifyAccountantsOnHrEvent(tx, {
        eventType: 'DELETED_EMPLOYEE',
        employeeName: user.profile?.fullName || user.userCode,
        userCode: user.userCode,
        performedByName: actorName,
      });

      return { deleted: true, id };
    });
  }

  async grantVaultPoints(dto: GrantVaultPointsDto, actor: AuthenticatedUser) {
    if (!this.scope.isGlobalAdmin(actor)) {
      if (this.scope.isRegionAdmin(actor)) {
        await this.scope.assertUserInScope(actor, dto.userId);
      } else {
        throw forbidden('FORBIDDEN_GLOBAL_ADMIN', 'Chỉ Super Admin hoặc Admin Miền mới có quyền trao điểm thưởng Ví Tết');
      }
    }
    const year = dto.year || 2026;
    const cashValuePerPoint = dto.cashValuePerPoint || 1000;
    const points = dto.points;
    const grantType = dto.grantType || GrantVaultType.ANNUAL;
    const note = dto.note || (
      grantType === GrantVaultType.PROJECT_INSTANT
        ? 'Thưởng nóng'
        : grantType === GrantVaultType.PROJECT_VESTING
        ? 'Gói thưởng tích lũy quý'
        : 'Cấp điểm Ví Tết đầu năm'
    );

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: dto.userId },
        include: { profile: true },
      });
      if (!user) throw notFound('USER_NOT_FOUND', 'Không tìm thấy nhân viên');

      let vault = await tx.talentRetentionVault.findUnique({
        where: { userId_year: { userId: dto.userId, year } },
        include: { milestones: { orderBy: { quarter: 'asc' } } },
      });

      if (!vault) {
        vault = await tx.talentRetentionVault.create({
          data: {
            userId: dto.userId,
            year,
            grantedPoints: grantType === GrantVaultType.PROJECT_INSTANT ? 0 : points,
            instantBonusPoints: grantType === GrantVaultType.PROJECT_INSTANT ? points : 0,
            cashValuePerPoint,
            status: 'ACTIVE',
          },
          include: { milestones: { orderBy: { quarter: 'asc' } } },
        });
      }

      if (grantType === GrantVaultType.ANNUAL) {
        // Mode 1: ANNUAL VESTING (4 Quarters Evenly)
        vault = await tx.talentRetentionVault.update({
          where: { id: vault.id },
          data: {
            grantedPoints: points,
            cashValuePerPoint,
            status: 'ACTIVE',
          },
          include: { milestones: { orderBy: { quarter: 'asc' } } },
        });

        await tx.vestingMilestone.deleteMany({
          where: { vaultId: vault.id },
        });

        const qPoints = Math.floor(points / 4);
        const qRemainder = points - qPoints * 3;
        const qDates = [
          new Date(year, 2, 31),  // Q1: March 31
          new Date(year, 5, 30),  // Q2: June 30
          new Date(year, 8, 30),  // Q3: September 30
          new Date(year, 11, 31), // Q4: December 31
        ];

        for (let q = 1; q <= 4; q++) {
          const pts = q === 4 ? qRemainder : qPoints;
          const cash = pts * cashValuePerPoint;
          await tx.vestingMilestone.create({
            data: {
              vaultId: vault.id,
              quarter: q,
              unlockDate: qDates[q - 1],
              pointsToUnlock: pts,
              cashAmount: cash,
              isUnlocked: false,
              isWithdrawn: false,
            },
          });
        }

        await tx.vaultTransaction.create({
          data: {
            vaultId: vault.id,
            userId: dto.userId,
            type: 'GRANT_ANNUAL',
            points,
            cashAmount: points * cashValuePerPoint,
            quarterTarget: 'ALL',
            note,
          },
        });
      } else if (grantType === GrantVaultType.PROJECT_INSTANT) {
        // Mode 2: INSTANT BONUS (Available immediately)
        vault = await tx.talentRetentionVault.update({
          where: { id: vault.id },
          data: {
            instantBonusPoints: { increment: points },
            cashValuePerPoint,
          },
          include: { milestones: { orderBy: { quarter: 'asc' } } },
        });

        await tx.vaultTransaction.create({
          data: {
            vaultId: vault.id,
            userId: dto.userId,
            type: 'GRANT_PROJECT_INSTANT',
            points,
            cashAmount: points * cashValuePerPoint,
            quarterTarget: 'INSTANT',
            note,
          },
        });
      } else if (grantType === GrantVaultType.PROJECT_VESTING) {
        // Mode 3: PACED PROJECT VESTING (Divided evenly among remaining unwithdrawn quarters)
        let unwithdrawnMilestones = (vault.milestones || []).filter((m) => !m.isWithdrawn);

        if (unwithdrawnMilestones.length === 0) {
          // If no milestones exist yet, create 4 quarters
          const qDates = [
            new Date(year, 2, 31),
            new Date(year, 5, 30),
            new Date(year, 8, 30),
            new Date(year, 11, 31),
          ];
          for (let q = 1; q <= 4; q++) {
            await tx.vestingMilestone.create({
              data: {
                vaultId: vault.id,
                quarter: q,
                unlockDate: qDates[q - 1],
                pointsToUnlock: 0,
                cashAmount: 0,
                isUnlocked: false,
                isWithdrawn: false,
              },
            });
          }
          unwithdrawnMilestones = await tx.vestingMilestone.findMany({
            where: { vaultId: vault.id },
            orderBy: { quarter: 'asc' },
          });
        }

        const K = unwithdrawnMilestones.length;
        const ptsPerQ = Math.floor(points / K);
        const remainder = points - ptsPerQ * (K - 1);

        for (let i = 0; i < K; i++) {
          const m = unwithdrawnMilestones[i];
          const ptsToAdd = i === K - 1 ? remainder : ptsPerQ;
          const nextPts = m.pointsToUnlock + ptsToAdd;
          await tx.vestingMilestone.update({
            where: { id: m.id },
            data: {
              pointsToUnlock: nextPts,
              cashAmount: nextPts * cashValuePerPoint,
            },
          });
        }

        vault = await tx.talentRetentionVault.update({
          where: { id: vault.id },
          data: {
            grantedPoints: { increment: points },
            cashValuePerPoint,
          },
          include: { milestones: { orderBy: { quarter: 'asc' } } },
        });

        await tx.vaultTransaction.create({
          data: {
            vaultId: vault.id,
            userId: dto.userId,
            type: 'GRANT_PROJECT_VESTING',
            points,
            cashAmount: points * cashValuePerPoint,
            quarterTarget: 'FUTURE_QUARTERS',
            note,
          },
        });
      }

      // Ensure isRewardVaultEnabled is set to true
      await tx.user.update({
        where: { id: dto.userId },
        data: { isRewardVaultEnabled: true },
      });

      // Audit Log
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.vault.grant_points',
          entityType: 'TalentRetentionVault',
          entityId: vault.id,
          metadata: {
            userId: dto.userId,
            userCode: user.userCode,
            points,
            year,
            grantType,
            note,
            totalCash: points * cashValuePerPoint,
          },
        },
      });

      // Send notification to user
      const totalCashFormatted = (points * cashValuePerPoint).toLocaleString('vi-VN');
      const title =
        grantType === GrantVaultType.PROJECT_INSTANT
          ? 'Thưởng nóng'
          : grantType === GrantVaultType.PROJECT_VESTING
          ? 'Gói thưởng Tích lũy'
          : 'Trao thưởng Đặc quyền Ví Tết';
      const body =
        grantType === GrantVaultType.PROJECT_INSTANT
          ? `Bạn vừa được thưởng nóng ${points.toLocaleString('vi-VN')} điểm (~${totalCashFormatted} VNĐ) từ "${note}". Số điểm này có thể rút ngay về ngân hàng!`
          : grantType === GrantVaultType.PROJECT_VESTING
          ? `Bạn vừa được trao gói thưởng ${points.toLocaleString('vi-VN')} điểm (~${totalCashFormatted} VNĐ) từ "${note}", phân bổ đều vào các quý còn lại trong năm!`
          : `Ban Giám Đốc vừa trao tặng bạn ${points.toLocaleString('vi-VN')} điểm thưởng Ví Tết (~${totalCashFormatted} VNĐ)!`;

      const notif = await this.notifications.createForUsers(tx as any, [dto.userId], {
        type: 'SYSTEM' as NotificationType,
        title,
        body,
      });
      if (notif) this.notifications.emitCreated(notif);

      this.realtimeEvents.emitToUser(dto.userId, 'vault:points_granted', {
        userId: dto.userId,
        points,
        grantType,
        note,
      });
      this.realtimeEvents.emitToRoom('company', 'vault:points_granted', {
        userId: dto.userId,
        points,
        grantType,
        note,
      });

      return tx.talentRetentionVault.findUnique({
        where: { id: vault.id },
        include: {
          milestones: { orderBy: { quarter: 'asc' } },
          transactions: { orderBy: { createdAt: 'desc' }, take: 10 },
        },
      });
    });
  }

  async bulkGrantVaultPoints(dto: BulkGrantVaultPointsDto, actor: AuthenticatedUser) {
    if (!this.scope.isGlobalAdmin(actor)) {
      if (this.scope.isRegionAdmin(actor)) {
        if (dto.departmentId) await this.scope.assertDepartmentAccessAsync(actor, dto.departmentId);
        if (dto.userIds?.length) {
          for (const uid of dto.userIds) {
            await this.scope.assertUserInScope(actor, uid);
          }
        }
      } else {
        throw forbidden('FORBIDDEN_GLOBAL_ADMIN', 'Chỉ Super Admin hoặc Admin Miền mới có quyền trao điểm thưởng Ví Tết');
      }
    }
    let targetUserIds: string[] = dto.userIds || [];

    if (dto.departmentId) {
      const members = await this.prisma.departmentMember.findMany({
        where: { departmentId: dto.departmentId, leftAt: null },
        select: { userId: true },
      });
      targetUserIds = members.map((m) => m.userId);
    }

    if (targetUserIds.length === 0) {
      throw badRequest('NO_USERS_FOUND', 'Không tìm thấy nhân sự phù hợp để trao điểm');
    }

    return {
      success: true,
      totalGrantedUsers: targetUserIds.length,
      pointsPerUser: dto.points,
      grantType: dto.grantType || 'ANNUAL',
    };
  }

  async grantProjectPackage(dto: GrantProjectPackageDto, actor: AuthenticatedUser) {
    if (!this.scope.isGlobalAdmin(actor)) {
      if (this.scope.isRegionAdmin(actor)) {
        await this.scope.assertUserInScope(actor, dto.userId);
      } else {
        throw forbidden('FORBIDDEN_GLOBAL_ADMIN', 'Chỉ Super Admin hoặc Admin Miền mới có quyền trao gói thưởng Ví Tết');
      }
    }
    const year = dto.year || new Date().getFullYear();
    const cashValuePerPoint = dto.cashValuePerPoint || 1000;
    const points = dto.points;
    const durationMonths = dto.durationMonths && dto.durationMonths > 0 ? dto.durationMonths : 12;
    const intervalMonths = dto.intervalMonths && dto.intervalMonths > 0 ? dto.intervalMonths : 3;
    const startDate = dto.startDate ? new Date(dto.startDate) : new Date();
    const title = dto.title.trim();
    const note = dto.note || `Trao gói thưởng: ${title}`;

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: dto.userId },
        include: { profile: true },
      });
      if (!user) throw notFound('USER_NOT_FOUND', 'Không tìm thấy nhân viên');

      let vault = await tx.talentRetentionVault.findUnique({
        where: { userId_year: { userId: dto.userId, year } },
      });

      if (!vault) {
        vault = await tx.talentRetentionVault.create({
          data: {
            userId: dto.userId,
            year,
            grantedPoints: points,
            instantBonusPoints: 0,
            cashValuePerPoint,
            status: 'ACTIVE',
          },
        });
      } else {
        vault = await tx.talentRetentionVault.update({
          where: { id: vault.id },
          data: {
            grantedPoints: { increment: points },
            cashValuePerPoint,
            status: 'ACTIVE',
          },
        });
      }

      // Create ProjectGrantPackage
      const pkg = await tx.projectGrantPackage.create({
        data: {
          vaultId: vault.id,
          userId: dto.userId,
          title,
          totalPoints: points,
          cashValuePerPoint,
          startDate,
          durationMonths,
          intervalMonths,
          status: 'ACTIVE',
          note: dto.note,
        },
      });

      // Calculate milestones
      const N = Math.max(1, Math.floor(durationMonths / intervalMonths));
      const pointsPerMilestone = Math.floor(points / N);
      const now = new Date();

      for (let i = 1; i <= N; i++) {
        const pts = i === N ? points - pointsPerMilestone * (N - 1) : pointsPerMilestone;
        const milestoneUnlockDate = new Date(startDate);
        milestoneUnlockDate.setMonth(milestoneUnlockDate.getMonth() + i * intervalMonths);
        const isUnlocked = milestoneUnlockDate <= now;

        await tx.grantMilestone.create({
          data: {
            packageId: pkg.id,
            milestoneIndex: i,
            title: `Đợt ${i} (Sau ${i * intervalMonths} tháng)`,
            unlockDate: milestoneUnlockDate,
            pointsToUnlock: pts,
            cashAmount: pts * cashValuePerPoint,
            withdrawnPoints: 0,
            isUnlocked,
            isWithdrawn: false,
          },
        });
      }

      // Record transaction
      await tx.vaultTransaction.create({
        data: {
          vaultId: vault.id,
          userId: dto.userId,
          type: 'GRANT_PROJECT_VESTING',
          points,
          cashAmount: points * cashValuePerPoint,
          quarterTarget: `${title} (${N} đợt)`,
          note,
        },
      });

      // Enable Vault
      await tx.user.update({
        where: { id: dto.userId },
        data: { isRewardVaultEnabled: true },
      });

      // Audit Log
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.vault.grant_package',
          entityType: 'ProjectGrantPackage',
          entityId: pkg.id,
          metadata: {
            userId: dto.userId,
            userCode: user.userCode,
            title,
            points,
            year,
            durationMonths,
            intervalMonths,
            startDate: startDate.toISOString(),
            milestonesCount: N,
          },
        },
      });

      // Send Notification
      const totalCashFormatted = (points * cashValuePerPoint).toLocaleString('vi-VN');
      const notif = await this.notifications.createForUsers(tx as any, [dto.userId], {
        type: 'SYSTEM' as NotificationType,
        title: `Trao gói thưởng: ${title}`,
        body: `Bạn vừa được trao gói thưởng "${title}" với ${points.toLocaleString('vi-VN')} điểm (~${totalCashFormatted} VNĐ), chia thành ${N} đợt rút trong ${durationMonths} tháng!`,
      });
      if (notif) this.notifications.emitCreated(notif);

      this.realtimeEvents.emitToUser(dto.userId, 'vault:points_granted', {
        userId: dto.userId,
        points,
        title,
      });
      this.realtimeEvents.emitToRoom('company', 'vault:points_granted', {
        userId: dto.userId,
        points,
        title,
      });

      return tx.talentRetentionVault.findUnique({
        where: { id: vault.id },
        include: {
          packages: {
            include: { milestones: { orderBy: { milestoneIndex: 'asc' } } },
            orderBy: { createdAt: 'desc' },
          },
          milestones: { orderBy: { quarter: 'asc' } },
          transactions: { orderBy: { createdAt: 'desc' }, take: 10 },
        },
      });
    });
  }

  async bulkGrantProjectPackage(dto: BulkGrantProjectPackageDto, actor: AuthenticatedUser) {
    if (!this.scope.isGlobalAdmin(actor)) {
      if (this.scope.isRegionAdmin(actor)) {
        if (dto.departmentId) await this.scope.assertDepartmentAccessAsync(actor, dto.departmentId);
        if (dto.userIds?.length) {
          for (const uid of dto.userIds) {
            await this.scope.assertUserInScope(actor, uid);
          }
        }
      } else {
        throw forbidden('FORBIDDEN_GLOBAL_ADMIN', 'Chỉ Super Admin hoặc Admin Miền mới có quyền trao gói thưởng Ví Tết');
      }
    }
    let targetUserIds: string[] = dto.userIds || [];

    if (dto.departmentId) {
      const members = await this.prisma.departmentMember.findMany({
        where: { departmentId: dto.departmentId, leftAt: null },
        select: { userId: true },
      });
      targetUserIds = members.map((m) => m.userId);
    }

    if (targetUserIds.length === 0) {
      throw badRequest('NO_USERS_FOUND', 'Không tìm thấy nhân sự phù hợp để trao gói thưởng');
    }

    const results = [];
    for (const uId of targetUserIds) {
      const res = await this.grantProjectPackage(
        {
          userId: uId,
          title: dto.title,
          points: dto.points,
          year: dto.year,
          cashValuePerPoint: dto.cashValuePerPoint,
          startDate: dto.startDate,
          durationMonths: dto.durationMonths,
          intervalMonths: dto.intervalMonths,
          note: dto.note,
        },
        actor,
      );
      results.push(res);
    }

    return {
      success: true,
      totalGrantedUsers: results.length,
      pointsPerUser: dto.points,
      title: dto.title,
    };
  }

  async withdrawVaultPoints(dto: WithdrawVaultPointsDto, userId: string) {
    const currentYear = new Date().getFullYear();
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        include: { profile: true },
      });
      if (!user) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');
      if (!user.isRewardVaultEnabled) {
        throw badRequest('VAULT_DISABLED', 'Tính năng Ví Tết chưa được kích hoạt cho tài khoản này');
      }

      const existingVault = await tx.talentRetentionVault.findFirst({
        where: { userId, year: currentYear },
        select: { id: true },
      });
      if (!existingVault) throw notFound('VAULT_NOT_FOUND', 'Chưa tìm thấy ví thưởng của năm hiện tại');

      // Tự động kiểm tra và phân bổ lại các đợt quá hạn 15 ngày
      await this.rebalanceExpiredMilestones(existingVault.id, tx);

      const vault = await tx.talentRetentionVault.findFirst({
        where: { id: existingVault.id },
        include: {
          packages: {
            where: { status: 'ACTIVE' },
            orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
            include: {
              milestones: { orderBy: { milestoneIndex: 'asc' } },
            },
          },
          milestones: { orderBy: { quarter: 'asc' } },
        },
      });
      if (!vault) throw notFound('VAULT_NOT_FOUND', 'Chưa tìm thấy ví thưởng của năm hiện tại');

      const instantBonusPoints = vault.instantBonusPoints || 0;
      const cashValuePerPoint = Number(vault.cashValuePerPoint || 1000);
      const now = new Date();

      // Calculate total available points across packages and legacy milestones:
      // "Đợt nào rút đợt đó" — Chỉ rút chính xác các đợt ĐÃ ĐẾN HẠN (unlockDate <= now), không cho ứng trước các đợt tương lai.
      let packageAvailablePoints = 0;
      for (const pkg of vault.packages || []) {
        for (const m of pkg.milestones || []) {
          if (new Date(m.unlockDate) <= now && !m.isWithdrawn) {
            packageAvailablePoints += Math.max(0, (m.pointsToUnlock || 0) - (m.withdrawnPoints || 0));
          }
        }
      }

      let legacyMilestonePoints = 0;
      for (const m of vault.milestones || []) {
        if (new Date(m.unlockDate) <= now && !m.isWithdrawn) {
          legacyMilestonePoints += (m.pointsToUnlock || 0);
        }
      }

      const maxWithdrawable = instantBonusPoints + packageAvailablePoints + legacyMilestonePoints;

      if (maxWithdrawable <= 0) {
        throw badRequest(
          'VAULT_NOT_YET_DUE',
          'Hiện tại chưa có đợt thưởng nào đến hạn mở khóa để rút.',
        );
      }

      // Đợt nào rút đợt đó: Rút toàn bộ số điểm khả dụng của các đợt đã mở khóa
      const pointsToWithdraw = maxWithdrawable;

      if (pointsToWithdraw > maxWithdrawable) {
        throw badRequest(
          'EXCEEDS_MAX_WITHDRAWABLE',
          `Số điểm yêu cầu rút (${pointsToWithdraw.toLocaleString('vi-VN')} điểm) vượt quá hạn mức tối đa cho phép của đợt này (${maxWithdrawable.toLocaleString('vi-VN')} điểm). Lưu ý: Ở Đợt 1 chỉ được rút toàn bộ hạn mức Đợt 1; Từ Đợt 2 được rút linh hoạt nhưng phải bảo lưu mốc cuối cùng để tất toán cuối niên độ.`,
        );
      }

      let remainingToDeduct = pointsToWithdraw;
      let deductedInstant = 0;

      // 1. Deduct from Instant Bonus Points
      if (remainingToDeduct > 0 && instantBonusPoints > 0) {
        deductedInstant = Math.min(remainingToDeduct, instantBonusPoints);
        remainingToDeduct -= deductedInstant;
        await tx.talentRetentionVault.update({
          where: { id: vault.id },
          data: { instantBonusPoints: instantBonusPoints - deductedInstant },
        });
        await tx.vaultTransaction.create({
          data: {
            vaultId: vault.id,
            userId,
            type: 'WITHDRAW_REGULAR',
            points: -deductedInstant,
            cashAmount: deductedInstant * cashValuePerPoint,
            quarterTarget: 'INSTANT',
            note: dto.note || 'Rút điểm thưởng nóng',
          },
        });
      }

      // 2. Sequential FIFO Deduction: Unlocked Milestones in Packages (unlockDate <= now)
      // Packages are already sorted by startDate ASC, createdAt ASC
      if (remainingToDeduct > 0) {
        for (const pkg of vault.packages || []) {
          if (remainingToDeduct <= 0) break;
          const unlockedMilestones = (pkg.milestones || []).filter(
            (m) => !m.isWithdrawn && (m.pointsToUnlock - m.withdrawnPoints > 0) && new Date(m.unlockDate) <= now,
          );
          for (const m of unlockedMilestones) {
            if (remainingToDeduct <= 0) break;
            const availableInMilestone = m.pointsToUnlock - m.withdrawnPoints;
            const pts = Math.min(remainingToDeduct, availableInMilestone);
            remainingToDeduct -= pts;
            const newWithdrawn = m.withdrawnPoints + pts;
            const isFullyWithdrawn = newWithdrawn >= m.pointsToUnlock;

            await tx.grantMilestone.update({
              where: { id: m.id },
              data: {
                withdrawnPoints: newWithdrawn,
                isWithdrawn: isFullyWithdrawn,
                isUnlocked: true,
                withdrawnAt: isFullyWithdrawn ? new Date() : m.withdrawnAt,
              },
            });

            await tx.vaultTransaction.create({
              data: {
                vaultId: vault.id,
                userId,
                type: 'WITHDRAW_REGULAR',
                points: -pts,
                cashAmount: pts * cashValuePerPoint,
                quarterTarget: `${pkg.title} - ${m.title}`,
                note: dto.note || `Rút hạn mức ${pkg.title} (${m.title})`,
              },
            });
          }
        }
      }

      // 2.1 Deduct from unlocked legacy milestones if any
      if (remainingToDeduct > 0) {
        const unlockedLegacy = (vault.milestones || []).filter(
          (m) => !m.isWithdrawn && m.pointsToUnlock > 0 && new Date(m.unlockDate) <= now,
        );
        for (const m of unlockedLegacy) {
          if (remainingToDeduct <= 0) break;
          const pts = Math.min(remainingToDeduct, m.pointsToUnlock);
          remainingToDeduct -= pts;
          const nextPts = m.pointsToUnlock - pts;
          await tx.vestingMilestone.update({
            where: { id: m.id },
            data: {
              pointsToUnlock: nextPts,
              cashAmount: nextPts * cashValuePerPoint,
              isWithdrawn: nextPts === 0,
              withdrawnAt: nextPts === 0 ? new Date() : undefined,
            },
          });
          await tx.vaultTransaction.create({
            data: {
              vaultId: vault.id,
              userId,
              type: 'WITHDRAW_REGULAR',
              points: -pts,
              cashAmount: pts * cashValuePerPoint,
              quarterTarget: `Q${m.quarter}`,
              note: dto.note || `Rút hạn mức Quý ${m.quarter}`,
            },
          });
        }
      }

      // 3. Advance Withdrawal from future locked milestones (Reverse Waterfall: last milestone to first)
      if (remainingToDeduct > 0) {
        for (const pkg of [...(vault.packages || [])].reverse()) {
          if (remainingToDeduct <= 0) break;
          const futureMilestones = (pkg.milestones || [])
            .filter((m) => !m.isWithdrawn && (m.pointsToUnlock - m.withdrawnPoints > 0) && new Date(m.unlockDate) > now)
            .sort((a, b) => b.milestoneIndex - a.milestoneIndex);

          for (const m of futureMilestones) {
            if (remainingToDeduct <= 0) break;
            const availableInMilestone = m.pointsToUnlock - m.withdrawnPoints;
            const pts = Math.min(remainingToDeduct, availableInMilestone);
            remainingToDeduct -= pts;
            const newWithdrawn = m.withdrawnPoints + pts;
            const isFullyWithdrawn = newWithdrawn >= m.pointsToUnlock;

            await tx.grantMilestone.update({
              where: { id: m.id },
              data: {
                withdrawnPoints: newWithdrawn,
                isWithdrawn: isFullyWithdrawn,
                withdrawnAt: isFullyWithdrawn ? new Date() : m.withdrawnAt,
              },
            });

            await tx.vaultTransaction.create({
              data: {
                vaultId: vault.id,
                userId,
                type: 'WITHDRAW_ADVANCE',
                points: -pts,
                cashAmount: pts * cashValuePerPoint,
                quarterTarget: `${pkg.title} - ${m.title}`,
                note: `Rút ứng trước từ ${pkg.title} (${m.title})${dto.note ? ': ' + dto.note : ''}`,
              },
            });
          }
        }
      }

      // 3.1 Advance withdrawal from legacy future milestones if still needed
      if (remainingToDeduct > 0) {
        const futureMilestones = (vault.milestones || [])
          .filter((m) => !m.isWithdrawn && m.pointsToUnlock > 0 && new Date(m.unlockDate) > now)
          .sort((a, b) => b.quarter - a.quarter);

        for (const m of futureMilestones) {
          if (remainingToDeduct <= 0) break;
          const pts = Math.min(remainingToDeduct, m.pointsToUnlock);
          remainingToDeduct -= pts;
          const nextPts = m.pointsToUnlock - pts;
          await tx.vestingMilestone.update({
            where: { id: m.id },
            data: {
              pointsToUnlock: nextPts,
              cashAmount: nextPts * cashValuePerPoint,
              isWithdrawn: nextPts === 0,
              withdrawnAt: nextPts === 0 ? new Date() : undefined,
            },
          });
          await tx.vaultTransaction.create({
            data: {
              vaultId: vault.id,
              userId,
              type: 'WITHDRAW_ADVANCE',
              points: -pts,
              cashAmount: pts * cashValuePerPoint,
              quarterTarget: `Q${m.quarter}`,
              note: `Rút ứng trước từ Quý ${m.quarter}${dto.note ? ': ' + dto.note : ''}`,
            },
          });
        }
      }

      // 4. Create Withdrawal Request
      const totalCash = pointsToWithdraw * cashValuePerPoint;
      const employeeName = user.profile?.fullName || user.userCode;
      const request = await tx.rewardWithdrawalRequest.create({
        data: {
          userId,
          pointsWithdrawn: pointsToWithdraw,
          cashAmount: totalCash,
          bankName: dto.bankName || 'Tài khoản lương / Nội bộ',
          bankAccountNumber: dto.bankAccountNumber || 'Theo hồ sơ',
          bankAccountName: (dto.bankAccountName || employeeName).toUpperCase(),
          note: dto.note || undefined,
          status: 'PENDING_ADMIN',
        },
      });

      // 5. Send Notifications
      // 5.1 Notify Admins
      let regionId: string | null = null;
      const member = await tx.departmentMember.findFirst({
        where: { userId: user.id, leftAt: null },
        select: { department: { select: { branch: { select: { regionId: true } } } } }
      });
      if (member?.department?.branch?.regionId) {
        regionId = member.department.branch.regionId;
      }

      const adminUsers = await tx.userRole.findMany({
        where: { role: { code: 'ADMIN' }, user: { accountStatus: 'ACTIVE', isActive: true, deletedAt: null } },
        select: { userId: true, scopeType: true, scopeId: true },
      });
      const adminIdsSet = new Set<string>();
      adminUsers.forEach(ur => {
        if (ur.scopeType === 'GLOBAL' || !ur.scopeType) {
          adminIdsSet.add(ur.userId);
        } else if (ur.scopeType === 'REGION' && ur.scopeId === regionId) {
          adminIdsSet.add(ur.userId);
        }
      });
      const adminIds = Array.from(adminIdsSet);

      if (adminIds.length > 0) {
        const adminNotif = await this.notifications.createForUsers(tx as any, adminIds, {
          type: 'SYSTEM' as NotificationType,
          title: 'Yêu cầu rút Ví Thưởng mới',
          body: `Nhân viên ${employeeName} vừa gửi yêu cầu rút ${pointsToWithdraw.toLocaleString('vi-VN')} điểm (~${totalCash.toLocaleString('vi-VN')} VNĐ)${dto.note ? ` (Ghi chú: ${dto.note})` : ''}. Vui lòng phê duyệt.`,
        });
        if (adminNotif) this.notifications.emitCreated(adminNotif);
      }

      // 5.2 Notify Employee
      const notif = await this.notifications.createForUsers(tx as any, [userId], {
        type: 'SYSTEM' as NotificationType,
        title: 'Yêu cầu rút điểm Ví Thưởng đã được gửi',
        body: `Bạn đã gửi yêu cầu rút toàn bộ ${pointsToWithdraw.toLocaleString('vi-VN')} điểm (~${totalCash.toLocaleString('vi-VN')} VNĐ)${dto.bankName ? ` về tài khoản ${dto.bankName}` : ''}. Yêu cầu đang được chuyển đến Ban Giám Đốc để phê duyệt.`,
      });
      if (notif) this.notifications.emitCreated(notif);

      this.realtimeEvents.emitToRoom('company', 'vault:withdrawal_created', {
        requestId: request.id,
        userId,
        pointsWithdrawn: pointsToWithdraw,
        cashAmount: totalCash,
      });

      return {
        success: true,
        requestId: request.id,
        pointsWithdrawn: dto.points,
        cashAmount: totalCash,
        remainingInstantPoints: instantBonusPoints - deductedInstant,
        vault: await tx.talentRetentionVault.findUnique({
          where: { id: vault.id },
          include: {
            packages: {
              include: { milestones: { orderBy: { milestoneIndex: 'asc' } } },
            },
            milestones: { orderBy: { quarter: 'asc' } },
            transactions: { orderBy: { createdAt: 'desc' }, take: 10 },
          },
        }),
      };
    });
  }

  async getVaultWithdrawalRequests(query: WithdrawalQueryDto, actor?: AuthenticatedUser) {
    const page = Math.max(1, query.page || 1);
    const limit = Math.max(1, Math.min(100, query.limit || 20));
    const skip = (page - 1) * limit;

    let scopeFilter: Prisma.RewardWithdrawalRequestWhereInput = {};
    if (actor) {
      const visibleDepts = await this.scope.getVisibleDepartmentIds(actor);
      if (visibleDepts !== null) {
        scopeFilter = {
          user: {
            departmentLinks: {
              some: {
                leftAt: null,
                departmentId: { in: visibleDepts.length > 0 ? visibleDepts : ['00000000-0000-0000-0000-000000000000'] },
              },
            },
          },
        };
      }
    }

    const where: Prisma.RewardWithdrawalRequestWhereInput = {
      ...scopeFilter,
    };

    if (query.status && query.status !== 'ALL') {
      where.status = query.status as any;
    }

    if (query.search) {
      where.OR = [
        { bankAccountName: { contains: query.search, mode: 'insensitive' } },
        { bankAccountNumber: { contains: query.search, mode: 'insensitive' } },
        { bankName: { contains: query.search, mode: 'insensitive' } },
        { user: { userCode: { contains: query.search, mode: 'insensitive' } } },
        { user: { profile: { fullName: { contains: query.search, mode: 'insensitive' } } } },
      ];
    }

    const [items, total, pendingAdminCount, pendingAccountantCount, paidCount, rejectedCount] = await Promise.all([
      this.prisma.rewardWithdrawalRequest.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: {
              id: true,
              userCode: true,
              email: true,
              phone: true,
              profile: {
                select: {
                  fullName: true,
                  avatarUrl: true,
                  position: true,
                },
              },
              departmentLinks: {
                where: { leftAt: null, isPrimary: true },
                include: { department: true, position: true },
              },
            },
          },
        },
      }),
      this.prisma.rewardWithdrawalRequest.count({ where }),
      this.prisma.rewardWithdrawalRequest.count({ where: { status: 'PENDING_ADMIN', ...scopeFilter } }),
      this.prisma.rewardWithdrawalRequest.count({ where: { status: 'PENDING_ACCOUNTANT', ...scopeFilter } }),
      this.prisma.rewardWithdrawalRequest.count({ where: { status: 'PAID', ...scopeFilter } }),
      this.prisma.rewardWithdrawalRequest.count({ where: { status: 'REJECTED', ...scopeFilter } }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      counts: {
        PENDING_ADMIN: pendingAdminCount,
        PENDING_ACCOUNTANT: pendingAccountantCount,
        PAID: paidCount,
        REJECTED: rejectedCount,
        TOTAL: pendingAdminCount + pendingAccountantCount + paidCount + rejectedCount,
      },
    };
  }

  async adminApproveWithdrawal(id: string, dto: AdminApproveWithdrawalDto, actor: AuthenticatedUser) {
    if (!this.scope.isGlobalAdmin(actor)) {
      if (this.scope.isRegionAdmin(actor)) {
        const req = await this.prisma.rewardWithdrawalRequest.findUnique({
          where: { id },
          select: { userId: true },
        });
        if (req) await this.scope.assertUserInScope(actor, req.userId);
      } else {
        throw forbidden('FORBIDDEN_GLOBAL_ADMIN', 'Chỉ Super Admin hoặc Admin Miền mới có quyền phê duyệt yêu cầu rút tiền Ví Tết');
      }
    }
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.rewardWithdrawalRequest.findUnique({
        where: { id },
        include: {
          user: {
            include: { profile: true },
          },
        },
      });
      if (!request) throw notFound('REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu rút tiền');
      if (request.status !== 'PENDING_ADMIN') {
        throw badRequest('INVALID_STATUS', `Chỉ có thể phê duyệt yêu cầu ở trạng thái Chờ Admin duyệt (Hiện tại: ${request.status})`);
      }

      const updated = await tx.rewardWithdrawalRequest.update({
        where: { id },
        data: {
          status: 'PENDING_ACCOUNTANT',
          adminApprovedBy: actor.userId,
          adminApprovedAt: new Date(),
          adminNote: dto.note || undefined,
        },
        include: {
          user: {
            select: {
              id: true,
              userCode: true,
              profile: { select: { fullName: true, avatarUrl: true } },
            },
          },
        },
      });

      // Audit Log
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.vault.approve_withdrawal',
          entityType: 'RewardWithdrawalRequest',
          entityId: id,
          metadata: {
            requestId: id,
            userId: request.userId,
            points: request.pointsWithdrawn,
            cashAmount: request.cashAmount,
            note: dto.note,
          },
        },
      });

      // Notify Accountants & Admins
      const accountantUsers = await tx.userRole.findMany({
        where: { role: { code: { in: ['ACCOUNTANT', 'ADMIN'] } } },
        select: { userId: true },
      });
      const accountantIds = [...new Set(accountantUsers.map((u) => u.userId))];

      const empName = request.user.profile?.fullName || request.user.userCode;
      const cashFormatted = Number(request.cashAmount).toLocaleString('vi-VN');

      if (accountantIds.length > 0) {
        const notifAccountants = await this.notifications.createForUsers(tx as any, accountantIds, {
          type: 'SYSTEM' as NotificationType,
          title: 'Lệnh chi tiền Ví Thưởng',
          body: `Admin đã phê duyệt yêu cầu rút tiền của ${empName} (~${cashFormatted} VNĐ). Vui lòng thực hiện chuyển khoản vào TK ${request.bankName} - ${request.bankAccountNumber} (${request.bankAccountName}) và xác nhận.`,
        });
        if (notifAccountants) this.notifications.emitCreated(notifAccountants);
      }

      // Notify Employee
      const notifEmployee = await this.notifications.createForUsers(tx as any, [request.userId], {
        type: 'SYSTEM' as NotificationType,
        title: 'Yêu cầu rút tiền đã được Ban Giám Đốc duyệt',
        body: `Ban Giám Đốc đã phê duyệt yêu cầu rút ${cashFormatted} VNĐ của bạn. Yêu cầu đang được chuyển sang bộ phận Kế toán để thực hiện chi trả.`,
      });
      if (notifEmployee) this.notifications.emitCreated(notifEmployee);

      this.realtimeEvents.emitToRoom('company', 'vault:withdrawal_updated', {
        requestId: id,
        userId: request.userId,
        status: 'PENDING_ACCOUNTANT',
      });

      return updated;
    });
  }

  async accountantConfirmWithdrawal(id: string, dto: AccountantConfirmWithdrawalDto, actor: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.rewardWithdrawalRequest.findUnique({
        where: { id },
        include: {
          user: {
            include: { profile: true },
          },
        },
      });
      if (!request) throw notFound('REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu rút tiền');
      if (request.status !== 'PENDING_ACCOUNTANT') {
        throw badRequest('INVALID_STATUS', `Chỉ có thể xác nhận chi tiền cho yêu cầu ở trạng thái Chờ Kế toán chi tiền (Hiện tại: ${request.status})`);
      }

      const updated = await tx.rewardWithdrawalRequest.update({
        where: { id },
        data: {
          status: 'PAID',
          accountantConfirmedBy: actor.userId,
          accountantConfirmedAt: new Date(),
          accountantNote: dto.note || undefined,
          transactionReference: dto.transactionReference || undefined,
        },
        include: {
          user: {
            select: {
              id: true,
              userCode: true,
              profile: { select: { fullName: true, avatarUrl: true } },
            },
          },
        },
      });

      // Audit Log
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'accountant.vault.confirm_paid',
          entityType: 'RewardWithdrawalRequest',
          entityId: id,
          metadata: {
            requestId: id,
            userId: request.userId,
            points: request.pointsWithdrawn,
            cashAmount: request.cashAmount,
            transactionReference: dto.transactionReference,
            note: dto.note,
          },
        },
      });

      // Notify Employee
      const cashFormatted = Number(request.cashAmount).toLocaleString('vi-VN');
      const notifPaid = await this.notifications.createForUsers(tx as any, [request.userId], {
        type: 'SYSTEM' as NotificationType,
        title: 'Chuyển tiền thưởng thành công',
        body: `Bộ phận Kế toán đã hoàn tất chuyển ${cashFormatted} VNĐ về tài khoản ${request.bankName} (${request.bankAccountNumber} - ${request.bankAccountName})${dto.transactionReference ? ` [Mã GD: ${dto.transactionReference}]` : ''}. Vui lòng kiểm tra tài khoản ngân hàng!`,
      });
      if (notifPaid) this.notifications.emitCreated(notifPaid);

      this.realtimeEvents.emitToRoom('company', 'vault:withdrawal_updated', {
        requestId: id,
        userId: request.userId,
        status: 'PAID',
      });

      return updated;
    });
  }

  async rejectWithdrawal(id: string, dto: RejectWithdrawalDto, actor: AuthenticatedUser) {
    if (!this.scope.isGlobalAdmin(actor) && !actor.roles?.includes('ACCOUNTANT')) {
      if (this.scope.isRegionAdmin(actor)) {
        const req = await this.prisma.rewardWithdrawalRequest.findUnique({
          where: { id },
          select: { userId: true },
        });
        if (req) await this.scope.assertUserInScope(actor, req.userId);
      } else {
        throw forbidden('FORBIDDEN_GLOBAL_ADMIN', 'Chỉ Super Admin, Admin Miền hoặc Kế toán mới có quyền từ chối yêu cầu rút tiền');
      }
    }
    const currentYear = new Date().getFullYear();
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.rewardWithdrawalRequest.findUnique({
        where: { id },
        include: {
          user: {
            include: { profile: true },
          },
        },
      });
      if (!request) throw notFound('REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu rút tiền');
      if (request.status === 'PAID' || request.status === 'REJECTED') {
        throw badRequest('INVALID_STATUS', `Không thể từ chối yêu cầu đã ở trạng thái ${request.status}`);
      }

      const updated = await tx.rewardWithdrawalRequest.update({
        where: { id },
        data: {
          status: 'REJECTED',
          rejectedBy: actor.userId,
          rejectedAt: new Date(),
          rejectReason: dto.reason,
        },
        include: {
          user: {
            select: {
              id: true,
              userCode: true,
              profile: { select: { fullName: true, avatarUrl: true } },
            },
          },
        },
      });

      // Refund points to user's vault
      const vault = await tx.talentRetentionVault.findFirst({
        where: { userId: request.userId, year: currentYear },
        include: { milestones: { orderBy: { quarter: 'asc' } } },
      });

      if (vault) {
        const cashValuePerPoint = Number(vault.cashValuePerPoint || 1000);
        let pointsToRefund = request.pointsWithdrawn;

        // Refund to milestones in forward quarter order Q1 -> Q2 -> Q3 -> Q4
        const milestones = vault.milestones || [];
        const quarterAlloc = Math.floor(vault.grantedPoints / 4);

        for (const m of milestones) {
          if (pointsToRefund <= 0) break;
          const targetPoints = m.quarter === 4 ? vault.grantedPoints - quarterAlloc * 3 : quarterAlloc;
          const currentPoints = m.pointsToUnlock;
          const shortfall = Math.max(0, targetPoints - currentPoints);

          if (shortfall > 0) {
            const addPts = Math.min(pointsToRefund, shortfall);
            pointsToRefund -= addPts;
            const newPts = currentPoints + addPts;
            await tx.vestingMilestone.update({
              where: { id: m.id },
              data: {
                pointsToUnlock: newPts,
                cashAmount: newPts * cashValuePerPoint,
                isWithdrawn: false,
                withdrawnAt: null,
              },
            });
          }
        }

        // If any points remaining to refund, add to instantBonusPoints
        if (pointsToRefund > 0) {
          await tx.talentRetentionVault.update({
            where: { id: vault.id },
            data: {
              instantBonusPoints: (vault.instantBonusPoints || 0) + pointsToRefund,
            },
          });
        }

        // Create Refund Transaction
        await tx.vaultTransaction.create({
          data: {
            vaultId: vault.id,
            userId: request.userId,
            type: 'REFUND_WITHDRAWAL',
            points: request.pointsWithdrawn,
            cashAmount: request.cashAmount,
            note: `Hoàn trả yêu cầu rút tiền bị từ chối: ${dto.reason}`,
          },
        });
      }

      // Audit Log
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'admin.vault.reject_withdrawal',
          entityType: 'RewardWithdrawalRequest',
          entityId: id,
          metadata: {
            requestId: id,
            userId: request.userId,
            points: request.pointsWithdrawn,
            cashAmount: request.cashAmount,
            reason: dto.reason,
          },
        },
      });

      // Notify Employee
      const cashFormatted = Number(request.cashAmount).toLocaleString('vi-VN');
      const notifReject = await this.notifications.createForUsers(tx as any, [request.userId], {
        type: 'SYSTEM' as NotificationType,
        title: 'Yêu cầu rút tiền bị từ chối',
        body: `Yêu cầu rút ${cashFormatted} VNĐ của bạn đã bị từ chối. Lý do: "${dto.reason}". Số điểm tương ứng (${request.pointsWithdrawn.toLocaleString('vi-VN')} điểm) đã được hoàn trả lại vào ví của bạn.`,
      });
      if (notifReject) this.notifications.emitCreated(notifReject);

      this.realtimeEvents.emitToRoom('company', 'vault:withdrawal_updated', {
        requestId: id,
        userId: request.userId,
        status: 'REJECTED',
      });

      return updated;
    });
  }

  /**
   * Tự động kiểm tra và phân bổ lại số điểm của các đợt thưởng quá hạn 15 ngày không rút.
   * Quy tắc: Nếu sau 15 ngày kể từ ngày mở khóa (unlockDate + 15 ngày) mà chưa rút hết,
   * số điểm còn lại sẽ được chia đều cho tất cả các đợt còn lại trong gói đó / niên độ đó.
   */
  async rebalanceExpiredMilestones(vaultId?: string, tx?: any) {
    const prismaClient = tx || this.prisma;
    const now = new Date();
    const FIFTEEN_DAYS_MS = 15 * 24 * 60 * 60 * 1000;

    const whereClause: any = vaultId ? { id: vaultId } : { status: 'ACTIVE' };
    const vaults = await prismaClient.talentRetentionVault.findMany({
      where: whereClause,
      include: {
        packages: {
          where: { status: 'ACTIVE' },
          include: {
            milestones: {
              orderBy: { milestoneIndex: 'asc' },
            },
          },
        },
        milestones: {
          orderBy: { quarter: 'asc' },
        },
      },
    });

    for (const vault of vaults) {
      const cashValuePerPoint = Number(vault.cashValuePerPoint || 1000);

      // 1. Phân bổ lại các đợt của ProjectGrantPackages
      for (const pkg of vault.packages || []) {
        const milestones = pkg.milestones || [];
        for (let i = 0; i < milestones.length; i++) {
          const currentM = milestones[i];
          const unlockTime = new Date(currentM.unlockDate).getTime();
          const expiryTime = unlockTime + FIFTEEN_DAYS_MS;
          const unwithdrawn = Math.max(0, currentM.pointsToUnlock - (currentM.withdrawnPoints || 0));

          // Quá hạn 15 ngày và vẫn còn điểm chưa rút
          if (now.getTime() > expiryTime && unwithdrawn > 0) {
            const futureMilestones = milestones.slice(i + 1);
            if (futureMilestones.length > 0) {
              const k = futureMilestones.length;
              const pointsPerM = Math.floor(unwithdrawn / k);
              const remainder = unwithdrawn % k;

              // Cộng dồn chia đều cho các đợt tương lai
              for (let j = 0; j < futureMilestones.length; j++) {
                const futM = futureMilestones[j];
                const added = pointsPerM + (j === futureMilestones.length - 1 ? remainder : 0);
                const newPoints = futM.pointsToUnlock + added;
                const newCash = newPoints * cashValuePerPoint;

                await prismaClient.grantMilestone.update({
                  where: { id: futM.id },
                  data: {
                    pointsToUnlock: newPoints,
                    cashAmount: newCash,
                  },
                });
                futM.pointsToUnlock = newPoints;
                futM.cashAmount = newCash as any;
              }

              // Khóa / kết thúc đợt quá hạn
              await prismaClient.grantMilestone.update({
                where: { id: currentM.id },
                data: {
                  pointsToUnlock: currentM.withdrawnPoints || 0,
                  cashAmount: (currentM.withdrawnPoints || 0) * cashValuePerPoint,
                  isWithdrawn: true,
                },
              });
              currentM.pointsToUnlock = currentM.withdrawnPoints || 0;
              currentM.isWithdrawn = true;

              // Ghi log giao dịch nhật ký ví
              await prismaClient.vaultTransaction.create({
                data: {
                  vaultId: vault.id,
                  userId: vault.userId,
                  type: 'GRANT_PROJECT_VESTING',
                  points: 0,
                  cashAmount: 0,
                  quarterTarget: `PKG_${pkg.id.slice(0, 8)}`,
                  note: `[HẾT HẠN 15 NGÀY] Đợt ${currentM.milestoneIndex} (${currentM.title}) quá hạn 15 ngày không rút (${unwithdrawn.toLocaleString('vi-VN')} điểm). Đã tự động phân bổ đều cho ${k} đợt còn lại của gói "${pkg.title}".`,
                },
              });
            }
          }
        }
      }

      // 2. Phân bổ lại các đợt theo Quý (Legacy VestingMilestone)
      const legacyMilestones = vault.milestones || [];
      for (let i = 0; i < legacyMilestones.length; i++) {
        const currentQ = legacyMilestones[i];
        const unlockTime = new Date(currentQ.unlockDate).getTime();
        const expiryTime = unlockTime + FIFTEEN_DAYS_MS;
        const unwithdrawn = currentQ.pointsToUnlock;

        if (now.getTime() > expiryTime && !currentQ.isWithdrawn && unwithdrawn > 0) {
          const futureQuarters = legacyMilestones.filter((q: any, idx: number) => idx > i && !q.isWithdrawn);
          if (futureQuarters.length > 0) {
            const k = futureQuarters.length;
            const pointsPerQ = Math.floor(unwithdrawn / k);
            const remainder = unwithdrawn % k;

            for (let j = 0; j < futureQuarters.length; j++) {
              const futQ = futureQuarters[j];
              const added = pointsPerQ + (j === futureQuarters.length - 1 ? remainder : 0);
              const newPoints = futQ.pointsToUnlock + added;
              const newCash = newPoints * cashValuePerPoint;

              await prismaClient.vestingMilestone.update({
                where: { id: futQ.id },
                data: {
                  pointsToUnlock: newPoints,
                  cashAmount: newCash,
                },
              });
              futQ.pointsToUnlock = newPoints;
              futQ.cashAmount = newCash as any;
            }

            await prismaClient.vestingMilestone.update({
              where: { id: currentQ.id },
              data: {
                pointsToUnlock: 0,
                cashAmount: 0,
                isWithdrawn: true,
              },
            });
            currentQ.pointsToUnlock = 0;
            currentQ.isWithdrawn = true;

            await prismaClient.vaultTransaction.create({
              data: {
                vaultId: vault.id,
                userId: vault.userId,
                type: 'GRANT_ANNUAL',
                points: 0,
                cashAmount: 0,
                quarterTarget: `Q${currentQ.quarter}`,
                note: `[HẾT HẠN 15 NGÀY] Quý ${currentQ.quarter} quá hạn 15 ngày không rút (${unwithdrawn.toLocaleString('vi-VN')} điểm). Đã tự động chia đều cho ${k} quý còn lại trong năm.`,
              },
            });
          }
        }
      }
    }
  }

  async getMyVault(userId: string) {
    const currentYear = new Date().getFullYear();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, userCode: true, isRewardVaultEnabled: true },
    });
    if (!user) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');

    // Tự động kiểm tra và phân bổ lại số điểm quá hạn 15 ngày trước khi trả về dữ liệu
    const userVault = await this.prisma.talentRetentionVault.findFirst({
      where: { userId, year: currentYear },
      select: { id: true },
    });
    if (userVault) {
      await this.rebalanceExpiredMilestones(userVault.id);
    }

    const [vault, withdrawalRequests] = await Promise.all([
      this.prisma.talentRetentionVault.findFirst({
        where: { userId, year: currentYear },
        include: {
          packages: {
            orderBy: { createdAt: 'desc' },
            include: {
              milestones: {
                orderBy: { milestoneIndex: 'asc' },
              },
            },
          },
          milestones: { orderBy: { quarter: 'asc' } },
          transactions: { orderBy: { createdAt: 'desc' }, take: 20 },
        },
      }),
      this.prisma.rewardWithdrawalRequest.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    if (!vault) {
      return {
        isVaultEnabled: Boolean(user.isRewardVaultEnabled),
        vault: null,
        withdrawalRequests: withdrawalRequests || [],
        stats: {
          totalGrantedPoints: 0,
          instantBonusPoints: 0,
          unlockedQuarterPoints: 0,
          lockedQuarterPoints: 0,
          unlockedPoints: 0,
          maxWithdrawable: 0,
          cashValuePerPoint: 1000,
        },
      };
    }

    const now = new Date();
    const instantBonusPoints = vault.instantBonusPoints || 0;
    const cashValuePerPoint = Number(vault.cashValuePerPoint || 1000);

    let unlockedQuarterPoints = 0;
    let lockedQuarterPoints = 0;
    let totalPackagePoints = 0;

    // Tally package milestones
    (vault.packages || []).forEach((pkg) => {
      totalPackagePoints += pkg.totalPoints;
      (pkg.milestones || []).forEach((m) => {
        const remaining = Math.max(0, m.pointsToUnlock - m.withdrawnPoints);
        if (remaining > 0) {
          if (new Date(m.unlockDate) <= now) {
            unlockedQuarterPoints += remaining;
          } else {
            lockedQuarterPoints += remaining;
          }
        }
      });
    });

    // Tally legacy milestones if any
    (vault.milestones || []).forEach((m) => {
      if (!m.isWithdrawn && m.pointsToUnlock > 0) {
        if (new Date(m.unlockDate) <= now) {
          unlockedQuarterPoints += m.pointsToUnlock;
        } else {
          lockedQuarterPoints += m.pointsToUnlock;
        }
      }
    });

    const totalGrantedPoints = totalPackagePoints > 0 ? totalPackagePoints : vault.grantedPoints;
    const unlockedPoints = instantBonusPoints + unlockedQuarterPoints;
    const remainingPoints = instantBonusPoints + unlockedQuarterPoints + lockedQuarterPoints;

    // Tally total withdrawn points
    let totalWithdrawnPoints = 0;
    (vault.packages || []).forEach((pkg) => {
      (pkg.milestones || []).forEach((m) => {
        totalWithdrawnPoints += (m.withdrawnPoints || 0);
      });
    });
    (vault.milestones || []).forEach((m) => {
      if (m.isWithdrawn) {
        totalWithdrawnPoints += (m.pointsToUnlock || 0);
      }
    });

    const totalGrantedCash = totalGrantedPoints * cashValuePerPoint;
    const totalWithdrawnCash = totalWithdrawnPoints * cashValuePerPoint;
    const remainingCash = remainingPoints * cashValuePerPoint;
    const unlockedCash = unlockedPoints * cashValuePerPoint;

    // "Đợt nào rút đợt đó": Hạn mức rút đúng bằng tổng điểm khả dụng của các đợt đã mở khóa
    const maxWithdrawable = unlockedPoints;
    const maxWithdrawableCash = maxWithdrawable * cashValuePerPoint;

    return {
      isVaultEnabled: Boolean(user.isRewardVaultEnabled),
      vault,
      withdrawalRequests: withdrawalRequests || [],
      stats: {
        totalGrantedPoints,
        totalGrantedCash,
        instantBonusPoints,
        unlockedQuarterPoints,
        lockedQuarterPoints,
        unlockedPoints,
        unlockedCash,
        totalWithdrawnPoints,
        totalWithdrawnCash,
        remainingPoints,
        remainingCash,
        maxWithdrawable,
        maxWithdrawableCash,
        cashValuePerPoint,
      },
    };
  }
}
