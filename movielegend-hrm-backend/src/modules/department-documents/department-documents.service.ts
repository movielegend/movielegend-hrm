import { Injectable } from '@nestjs/common';
import { NotificationType, Prisma, RoleScopeType, UploadPurpose } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { badRequest, forbidden, notFound } from '../../common/utils/error.util';
import { PrismaService } from '../../database/prisma.service';
import { DepartmentScopeService } from '../phase2-policy/department-scope.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UploadsService } from '../uploads/uploads.service';
import { CreateDepartmentDocumentDto } from './dto/create-department-document.dto';
import { QueryDepartmentDocumentDto } from './dto/query-department-document.dto';

@Injectable()
export class DepartmentDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: DepartmentScopeService,
    private readonly uploadsService: UploadsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private isHR(actor: AuthenticatedUser): boolean {
    return actor.roles?.some((r) => ['HR', 'HUMAN_RESOURCE', 'HR_ADMIN'].includes(r.toUpperCase())) ?? false;
  }

  private isLeader(actor: AuthenticatedUser, deptLeaderId?: string | null): boolean {
    if (actor.roles?.some((r) => ['LEADER', 'MANAGER', 'TRUONG_PHONG', 'DEPARTMENT_HEAD'].includes(r.toUpperCase()))) return true;
    if (actor.scopes?.some((s) => s.role === 'LEADER')) return true;
    if (deptLeaderId && deptLeaderId === actor.userId) return true;
    return false;
  }

  /** Lấy danh sách ID phòng ban mà user trực thuộc */
  private async getUserDepartmentIds(actor: AuthenticatedUser): Promise<string[]> {
    const members = await this.prisma.departmentMember.findMany({
      where: { userId: actor.userId, leftAt: null },
      select: { departmentId: true },
    });
    const ids = new Set<string>(members.map((m) => m.departmentId));

    // Thêm các phòng ban mà user có scope LEADER
    actor.scopes?.forEach((s) => {
      if (s.role === 'LEADER' && s.scopeType === 'DEPARTMENT' && s.scopeId) {
        ids.add(s.scopeId);
      }
    });

    // Thêm các phòng ban mà user là leaderUserId
    const ledDepts = await this.prisma.department.findMany({
      where: { leaderUserId: actor.userId, deletedAt: null },
      select: { id: true },
    });
    ledDepts.forEach((d) => ids.add(d.id));

    return Array.from(ids);
  }

  /** Xác định danh sách user nhận thông báo theo đúng Role & Scope */
  private async resolveRecipientUserIds(
    departmentId: string | null | undefined,
    uploaderUserId: string,
    dept?: { leaderUserId: string | null; branch?: { regionId: string | null } | null } | null,
  ): Promise<string[]> {
    const recipientIds = new Set<string>();

    if (!departmentId) {
      // 1. Tài liệu toàn công ty: Gửi cho tất cả nhân sự đang hoạt động trong hệ thống
      const activeUsers = await this.prisma.user.findMany({
        where: {
          deletedAt: null,
          isActive: true,
          id: { not: uploaderUserId },
        },
        select: { id: true },
      });
      return activeUsers.map((u) => u.id);
    }

    // 2. Tài liệu theo phòng ban:
    // a. Thành viên trực thuộc phòng ban (nhân viên, HR/kế toán thuộc phòng này)
    const members = await this.prisma.departmentMember.findMany({
      where: {
        departmentId,
        leftAt: null,
        user: { deletedAt: null, isActive: true },
      },
      select: { userId: true },
    });
    members.forEach((m) => recipientIds.add(m.userId));

    // b. Trưởng phòng ban (Leader)
    if (dept?.leaderUserId) {
      recipientIds.add(dept.leaderUserId);
    }

    // c. Các Leader có UserRole gán scope DEPARTMENT cho phòng ban này
    const scopedLeaders = await this.prisma.userRole.findMany({
      where: {
        role: { code: 'LEADER' },
        scopeType: RoleScopeType.DEPARTMENT,
        scopeId: departmentId,
        user: { deletedAt: null, isActive: true },
      },
      select: { userId: true },
    });
    scopedLeaders.forEach((r) => recipientIds.add(r.userId));

    // d. Admin Miền quản lý phòng ban này (thông qua branch.regionId)
    if (dept?.branch?.regionId) {
      const regionAdmins = await this.prisma.userRole.findMany({
        where: {
          role: { code: 'ADMIN' },
          scopeType: RoleScopeType.REGION,
          scopeId: dept.branch.regionId,
          user: { deletedAt: null, isActive: true },
        },
        select: { userId: true },
      });
      regionAdmins.forEach((r) => recipientIds.add(r.userId));
    }

    // e. Super Admin / Admin Tổng (GLOBAL scope)
    const globalAdmins = await this.prisma.userRole.findMany({
      where: {
        role: { code: 'ADMIN' },
        scopeType: RoleScopeType.GLOBAL,
        user: { deletedAt: null, isActive: true },
      },
      select: { userId: true },
    });
    globalAdmins.forEach((r) => recipientIds.add(r.userId));

    // Loại trừ chính người vừa đăng tải tài liệu
    recipientIds.delete(uploaderUserId);

    return Array.from(recipientIds);
  }

  /** Tạo mới tài liệu */
  async create(dto: CreateDepartmentDocumentDto, actor: AuthenticatedUser) {
    let companyId: string | null = null;
    let dept: any = null;
    const actualScope: 'COMPANY' | 'DEPARTMENT' | 'USERS' =
      dto.targetScope ||
      (dto.targetUserIds && dto.targetUserIds.length > 0
        ? 'USERS'
        : dto.departmentId
        ? 'DEPARTMENT'
        : 'COMPANY');

    const uniqueTargetUsers = Array.from(new Set((dto.targetUserIds || []).filter(Boolean)));

    if (actualScope === 'USERS') {
      if (uniqueTargetUsers.length === 0) {
        throw badRequest('RECIPIENTS_REQUIRED', 'Vui lòng chọn ít nhất 1 người nhận tài liệu');
      }
      if (!this.scope.isGlobalAdmin(actor) && !this.isHR(actor) && !this.scope.isRegionAdmin(actor) && !this.isLeader(actor)) {
        throw forbidden('DOCUMENT_CREATE_FORBIDDEN', 'Bạn không có quyền tải lên tài liệu nội bộ');
      }
      const firstCompany = await this.prisma.company.findFirst({ where: { deletedAt: null }, select: { id: true } });
      if (!firstCompany) throw notFound('COMPANY_NOT_FOUND', 'Không tìm thấy công ty');
      companyId = firstCompany.id;
    } else if (actualScope === 'COMPANY' || !dto.departmentId) {
      // Super Admin và HR mới được đăng tài liệu toàn công ty
      if (!this.scope.isGlobalAdmin(actor) && !this.isHR(actor)) {
        throw forbidden('GLOBAL_DOCUMENT_REQUIRES_SUPER_ADMIN', 'Chỉ Admin tổng hoặc Nhân sự (HR) mới có quyền đăng tài liệu toàn công ty');
      }
      const firstCompany = await this.prisma.company.findFirst({ where: { deletedAt: null }, select: { id: true } });
      if (!firstCompany) throw notFound('COMPANY_NOT_FOUND', 'Không tìm thấy công ty');
      companyId = firstCompany.id;
    } else {
      dept = await this.prisma.department.findUnique({
        where: { id: dto.departmentId, deletedAt: null },
        include: { branch: true },
      });
      if (!dept) throw notFound('DEPARTMENT_NOT_FOUND', 'Phòng ban không tồn tại');
      companyId = dept.companyId;

      // Kiểm tra quyền đăng theo phòng ban
      if (this.scope.isGlobalAdmin(actor) || this.isHR(actor)) {
        // Super Admin và HR có quyền đăng cho bất kỳ phòng ban nào
      } else if (this.scope.isRegionAdmin(actor)) {
        // Admin Miền chỉ được đăng cho các phòng ban trong miền mình
        const canAccess = await this.scope.canAccessDepartmentAsync(actor, dto.departmentId);
        if (!canAccess) {
          throw forbidden('REGION_SCOPE_FORBIDDEN', 'Bạn chỉ có quyền đăng tài liệu cho các phòng ban thuộc miền của mình');
        }
      } else if (this.isLeader(actor, dept.leaderUserId)) {
        // Leader chỉ được đăng cho phòng ban mình phụ trách
        const userDeptIds = await this.getUserDepartmentIds(actor);
        if (!userDeptIds.includes(dto.departmentId) && dept.leaderUserId !== actor.userId) {
          throw forbidden('LEADER_SCOPE_FORBIDDEN', 'Bạn chỉ có quyền đăng tài liệu cho phòng ban của mình');
        }
      } else {
        // Nhân viên thường, Kế toán không có quyền đăng tài liệu phòng ban nếu không phải Leader/Admin/HR
        throw forbidden('DOCUMENT_CREATE_FORBIDDEN', 'Bạn không có quyền tải lên tài liệu cho phòng ban này');
      }
    }

    if (!companyId) {
      throw badRequest('COMPANY_REQUIRED', 'Không xác định được công ty');
    }

    // Xác định trước danh sách người nhận thông báo theo đúng role và scope
    const targetUserIds =
      actualScope === 'USERS'
        ? uniqueTargetUsers.filter((id) => id !== actor.userId)
        : await this.resolveRecipientUserIds(dto.departmentId, actor.userId, dept);

    const notifTitle =
      actualScope === 'USERS'
        ? 'Bạn nhận được tài liệu nội bộ mới'
        : dto.departmentId
        ? 'Tài liệu phòng ban mới'
        : 'Tài liệu nội bộ mới';
    const notifBody =
      actualScope === 'USERS'
        ? `Bạn vừa được chia sẻ tài liệu: "${dto.title.trim()}".`
        : dto.departmentId
        ? `Phòng ${dept?.name || 'ban'} vừa có tài liệu mới: "${dto.title.trim()}".`
        : `Tài liệu toàn công ty "${dto.title.trim()}" vừa được phát hành.`;

    const { formatted, notifPayload } = await this.prisma.$transaction(async (tx) => {
      if (dto.fileId) {
        await this.uploadsService.attachTemporaryFiles(
          [dto.fileId],
          actor.userId,
          UploadPurpose.EMPLOYEE_DOCUMENT,
          tx,
        );
      }

      const created = await tx.departmentDocument.create({
        data: {
          companyId,
          departmentId: actualScope === 'DEPARTMENT' ? dto.departmentId || null : null,
          targetScope: actualScope,
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          category: dto.category || 'GENERAL',
          fileName: dto.fileName,
          fileUrl: dto.fileUrl,
          storageKey: dto.storageKey || null,
          mimeType: dto.mimeType || null,
          fileSize: dto.fileSize || null,
          uploadedById: actor.userId,
          ...(actualScope === 'USERS'
            ? {
                recipients: {
                  create: uniqueTargetUsers.map((userId) => ({ userId })),
                },
              }
            : {}),
        },
        include: this.documentInclude(),
      });

      let notifResult = null;
      if (targetUserIds.length > 0) {
        notifResult = await this.notificationsService.createForUsers(tx, targetUserIds, {
          type: NotificationType.SYSTEM,
          title: notifTitle,
          body: notifBody,
          metadata: {
            documentId: created.id,
            departmentId: created.departmentId,
            screen: 'DocumentList',
          },
        });
      }

      return { formatted: this.formatDocument(created), notifPayload: notifResult };
    });

    if (notifPayload) {
      this.notificationsService.emitCreated(notifPayload);
    }

    return formatted;
  }

  /** Lấy danh sách tài liệu theo đúng Scope phân quyền */
  async findAll(query: QueryDepartmentDocumentDto, actor: AuthenticatedUser) {
    const andConditions: Prisma.DepartmentDocumentWhereInput[] = [];
    const personalAccessOr: Prisma.DepartmentDocumentWhereInput[] = [
      { targetScope: 'USERS', recipients: { some: { userId: actor.userId } } },
      { targetScope: 'USERS', uploadedById: actor.userId },
    ];

    // 1. Phân quyền xem (Scoping)
    if (this.scope.isGlobalAdmin(actor) || this.isHR(actor)) {
      if (query.departmentId) {
        andConditions.push({ departmentId: query.departmentId });
      } else {
        andConditions.push({
          OR: [
            { targetScope: { not: 'USERS' } },
            ...personalAccessOr,
          ],
        });
      }
    } else if (this.scope.isRegionAdmin(actor)) {
      const regionDeptIds = (await this.scope.getVisibleDepartmentIds(actor)) || [];
      if (query.departmentId) {
        if (!regionDeptIds.includes(query.departmentId)) {
          throw forbidden('REGION_SCOPE_FORBIDDEN', 'Phòng ban này không thuộc miền quản lý của bạn');
        }
        andConditions.push({ departmentId: query.departmentId });
      } else {
        andConditions.push({
          OR: [
            { departmentId: { in: regionDeptIds } },
            { targetScope: 'COMPANY' },
            { departmentId: null, targetScope: { not: 'USERS' } },
            ...personalAccessOr,
          ],
        });
      }
    } else {
      const userDeptIds = await this.getUserDepartmentIds(actor);
      if (query.departmentId) {
        if (!userDeptIds.includes(query.departmentId)) {
          throw forbidden('DEPARTMENT_SCOPE_FORBIDDEN', 'Bạn chỉ có thể xem tài liệu phòng ban của mình');
        }
        andConditions.push({ departmentId: query.departmentId });
      } else {
        andConditions.push({
          OR: [
            { departmentId: { in: userDeptIds } },
            { targetScope: 'COMPANY' },
            { departmentId: null, targetScope: { not: 'USERS' } },
            ...personalAccessOr,
          ],
        });
      }
    }

    // 1.5 Bộ lọc phạm vi (Toàn công ty / Phòng ban / Cá nhân)
    if (query.scope === 'COMPANY') {
      andConditions.push({
        OR: [
          { targetScope: 'COMPANY' },
          { departmentId: null, targetScope: { not: 'USERS' } },
        ],
      });
    } else if (query.scope === 'DEPARTMENT') {
      andConditions.push({
        departmentId: { not: null },
        targetScope: { not: 'USERS' },
      });
    } else if (query.scope === 'PERSONAL') {
      andConditions.push({
        targetScope: 'USERS',
        OR: [
          { recipients: { some: { userId: actor.userId } } },
          { uploadedById: actor.userId },
        ],
      });
    }

    // 2. Bộ lọc danh mục
    if (query.category && query.category !== 'ALL') {
      andConditions.push({ category: query.category });
    }

    // 3. Tìm kiếm từ khóa
    if (query.search?.trim()) {
      const s = query.search.trim();
      andConditions.push({
        OR: [
          { title: { contains: s, mode: 'insensitive' } },
          { fileName: { contains: s, mode: 'insensitive' } },
          { description: { contains: s, mode: 'insensitive' } },
        ],
      });
    }

    const where: Prisma.DepartmentDocumentWhereInput = {
      deletedAt: null,
      ...(andConditions.length > 0 ? { AND: andConditions } : {}),
    };

    const page = query.page || 1;
    const limit = query.limit || 50;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.departmentDocument.findMany({
        where,
        include: this.documentInclude(),
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.departmentDocument.count({ where }),
    ]);

    return {
      items: items.map((doc) => this.formatDocument(doc)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /** Xem chi tiết 1 tài liệu */
  async findOne(id: string, actor: AuthenticatedUser) {
    const doc = await this.prisma.departmentDocument.findUnique({
      where: { id, deletedAt: null },
      include: this.documentInclude(),
    });
    if (!doc) throw notFound('DOCUMENT_NOT_FOUND', 'Tài liệu không tồn tại');

    // Kiểm tra quyền xem
    if (doc.targetScope === 'USERS') {
      const isRecipient = doc.recipients?.some((r: any) => r.userId === actor.userId);
      if (!isRecipient && doc.uploadedById !== actor.userId) {
        throw forbidden('DOCUMENT_SCOPE_FORBIDDEN', 'Bạn không có quyền xem tài liệu cá nhân này');
      }
    } else if (doc.departmentId) {
      if (this.scope.isGlobalAdmin(actor) || this.isHR(actor)) {
        // OK
      } else if (this.scope.isRegionAdmin(actor)) {
        const canAccess = await this.scope.canAccessDepartmentAsync(actor, doc.departmentId);
        if (!canAccess) throw forbidden('REGION_SCOPE_FORBIDDEN', 'Tài liệu không thuộc miền của bạn');
      } else {
        const userDeptIds = await this.getUserDepartmentIds(actor);
        if (!userDeptIds.includes(doc.departmentId)) {
          throw forbidden('DEPARTMENT_SCOPE_FORBIDDEN', 'Bạn không có quyền xem tài liệu của phòng ban này');
        }
      }
    }

    return this.formatDocument(doc);
  }

  /** Xóa tài liệu (Soft delete) */
  async remove(id: string, actor: AuthenticatedUser) {
    const doc = await this.prisma.departmentDocument.findUnique({
      where: { id, deletedAt: null },
    });
    if (!doc) throw notFound('DOCUMENT_NOT_FOUND', 'Tài liệu không tồn tại');

    // Quyền xóa:
    // - Super Admin & HR: xóa được hết
    // - Region Admin: xóa được tài liệu trong miền mình
    // - Leader: xóa được tài liệu trong phòng mình hoặc do mình tải lên
    // - Người tạo: xóa được tài liệu do chính mình tải lên
    if (this.scope.isGlobalAdmin(actor) || this.isHR(actor)) {
      // OK
    } else if (this.scope.isRegionAdmin(actor)) {
      if (doc.departmentId) {
        const canAccess = await this.scope.canAccessDepartmentAsync(actor, doc.departmentId);
        if (!canAccess) throw forbidden('REGION_SCOPE_FORBIDDEN', 'Không có quyền xóa tài liệu ngoài miền');
      } else {
        throw forbidden('GLOBAL_DOC_DELETE_FORBIDDEN', 'Chỉ Super Admin hoặc HR mới có quyền xóa tài liệu toàn công ty');
      }
    } else if (this.isLeader(actor)) {
      const userDeptIds = await this.getUserDepartmentIds(actor);
      const isMyDept = doc.departmentId && userDeptIds.includes(doc.departmentId);
      const isUploader = doc.uploadedById === actor.userId;
      if (!isMyDept && !isUploader) {
        throw forbidden('DELETE_FORBIDDEN', 'Bạn không có quyền xóa tài liệu này');
      }
    } else if (doc.uploadedById === actor.userId) {
      // Chính người upload xóa
    } else {
      throw forbidden('DELETE_FORBIDDEN', 'Bạn không có quyền xóa tài liệu này');
    }

    return this.prisma.departmentDocument.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  private documentInclude() {
    return {
      department: {
        select: {
          id: true,
          name: true,
          code: true,
          branch: {
            select: {
              id: true,
              name: true,
              code: true,
              region: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                },
              },
            },
          },
        },
      },
      uploadedBy: {
        select: {
          id: true,
          userCode: true,
          phone: true,
          profile: {
            select: {
              fullName: true,
              avatarUrl: true,
            },
          },
        },
      },
      recipients: {
        select: {
          userId: true,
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
      },
    };
  }

  private formatDocument<T extends Record<string, any>>(doc: T): T {
    if (!doc) return doc;
    return {
      ...doc,
      uploadedBy: doc.uploadedBy
        ? {
            ...doc.uploadedBy,
            fullName: doc.uploadedBy.profile?.fullName || 'Hệ thống',
          }
        : null,
      recipients: Array.isArray(doc.recipients)
        ? doc.recipients.map((r: any) => ({
            id: r.userId,
            userCode: r.user?.userCode || '',
            fullName: r.user?.profile?.fullName || r.user?.userCode || 'Nhân viên',
            avatarUrl: r.user?.profile?.avatarUrl || null,
          }))
        : [],
    };
  }
}
