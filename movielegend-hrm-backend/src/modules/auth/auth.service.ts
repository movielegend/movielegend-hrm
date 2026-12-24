import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { JwtSignOptions } from '@nestjs/jwt';
import {
  AccountStatus,
  ApprovalAction,
  ApprovalStatus,
  EmployeeRequestStatus,
  EmployeeRequestType,
  FacePoseType,
  DevicePlatform,
  Prisma,
  UploadPurpose,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { badRequest, conflict, notFound, unauthorized } from '../../common/utils/error.util';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UploadsService } from '../uploads/uploads.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { LogoutDto, RefreshDto } from './dto/refresh.dto';
import { RegisterDto } from './dto/register.dto';
import { RequestOtpDto, VerifyOtpDto, ResetPasswordDto } from './dto/forgot-password.dto';
import { HttpSmsService } from '../notifications/httpsms.service';
import { EmailService } from '../notifications/email.service';
import { RealtimeEventsService } from '../realtime/realtime-events.service';
import { randomUUID, randomInt, createHash } from 'crypto';

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
  platform?: 'WEB' | 'MOBILE';
  deviceId?: string;
}

export function detectClientPlatform(meta: RequestMeta): 'WEB' | 'MOBILE' {
  if (meta.platform) {
    return meta.platform.toUpperCase() === 'MOBILE' ? 'MOBILE' : 'WEB';
  }
  const ua = (meta.userAgent || '').toLowerCase();
  const mobilePatterns = [
    'dart',
    'flutter',
    'okhttp',
    'reactnative',
    'expo',
    'cfnetwork',
    'dalvik',
    'mobile-app',
    'movielegend-app',
  ];
  if (mobilePatterns.some((pattern) => ua.includes(pattern))) {
    return 'MOBILE';
  }
  if ((ua.includes('iphone') || ua.includes('android')) && (ua.includes('mobile_app') || ua.includes('wv'))) {
    return 'MOBILE';
  }
  return 'WEB';
}

interface TokenPayload extends AuthenticatedUser {}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly uploads: UploadsService,
    private readonly notifications: NotificationsService,
    private readonly httpSms: HttpSmsService,
    private readonly emailService: EmailService,
    private readonly realtime: RealtimeEventsService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async cleanupOldOtpTokens() {
    this.logger.log('Starting automated cleanup of OTP tokens older than 7 days...');
    try {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      const result = await this.prisma.otpToken.deleteMany({
        where: {
          createdAt: {
            lt: sevenDaysAgo,
          },
        },
      });
      this.logger.log(`Successfully deleted ${result.count} old OTP tokens.`);
    } catch (error) {
      this.logger.error('Failed to cleanup old OTP tokens', error);
    }
  }

  async register(dto: RegisterDto, meta: RequestMeta) {
    let faceFileIds: string[] = [];
    if (dto.faceImages && dto.faceImages.length > 0) {
      this.assertRequiredFaceImages(dto.faceImages.map((image) => image.pose));
      faceFileIds = dto.faceImages.map((image) => image.fileId).filter((id): id is string => Boolean(id));
      if (faceFileIds.length > 0 && faceFileIds.length !== 3) {
        throw badRequest('UPLOAD_FILE_REQUIRED', 'FACE_REGISTRATION requires uploaded references for all three poses');
      }
    }

    const idCardFileIds = [dto.idCardFrontFileId, dto.idCardBackFileId].filter((id): id is string => Boolean(id));

    const result = await this.prisma.$transaction(async (tx) => {
      const [existingPhone, existingEmail, existingCard, department] = await Promise.all([
        tx.user.findUnique({ where: { phone: dto.phone } }),
        dto.email ? tx.user.findUnique({ where: { email: dto.email } }) : null,
        dto.idCardNumber ? tx.employeeProfile.findUnique({ where: { idCardNumber: dto.idCardNumber } }) : null,
        dto.requestedDepartmentId
          ? tx.department.findFirst({
              where: { id: dto.requestedDepartmentId, isActive: true, deletedAt: null },
            })
          : null,
      ]);

      if (existingPhone) throw conflict('DUPLICATE_PHONE', 'Số điện thoại đã tồn tại');
      if (existingEmail) throw conflict('DUPLICATE_EMAIL', 'Email đã tồn tại');
      if (existingCard) throw conflict('DUPLICATE_ID_CARD', 'CCCD đã tồn tại');
      if (!department) throw badRequest('DEPARTMENT_NOT_FOUND', 'Phòng ban không tồn tại hoặc đã ngừng hoạt động');

      const frontFile = dto.idCardFrontFileId
        ? await tx.uploadedFile.findUnique({ where: { id: dto.idCardFrontFileId } })
        : null;
      const backFile = dto.idCardBackFileId
        ? await tx.uploadedFile.findUnique({ where: { id: dto.idCardBackFileId } })
        : null;

      if (!frontFile || !backFile) {
        throw badRequest(
          'ID_CARD_IMAGES_REQUIRED',
          'Vui lòng tải lên đầy đủ ảnh CCCD mặt trước và mặt sau',
        );
      }

      const idCardFrontUrl = frontFile.fileUrl;
      const idCardBackUrl = backFile.fileUrl;

      const passwordHash = await bcrypt.hash(dto.password, 12);
      const userCode = await this.prisma.nextUserCode(tx);
      const employeeRole = await tx.role.findUnique({ where: { code: 'EMPLOYEE' } });

      const user = await tx.user.create({
        data: {
          userCode,
          phone: dto.phone,
          email: dto.email,
          passwordHash,
          accountStatus: AccountStatus.PENDING,
          approvalStatus: ApprovalStatus.PENDING,
          isActive: false,
          profile: {
            create: {
              fullName: dto.fullName,
              dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined,
              gender: dto.gender,
              idCardNumber: dto.idCardNumber,
              idCardFrontUrl,
              idCardBackUrl,
              avatarUrl: dto.avatarUrl,
              joinDate: dto.joinDate ? new Date(dto.joinDate) : null,
            },
          },
          roles: employeeRole
            ? {
                create: {
                  roleId: employeeRole.id,
                },
              }
            : undefined,
          faceProfile: (dto.faceImages && dto.faceImages.length > 0) ? {
            create: {
              images: {
                createMany: {
                  data: dto.faceImages.map((image) => ({
                    pose: image.pose,
                    imageUrl: image.imageUrl,
                  })),
                },
              },
            },
          } : undefined,
        },
      });

      const request = await tx.userApprovalRequest.create({
        data: {
          userId: user.id,
          requestedDepartmentId: dto.requestedDepartmentId,
          histories: {
            create: {
              action: ApprovalAction.CREATED,
              note: 'Người dùng đăng ký tài khoản',
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: user.id,
          action: 'auth.register',
          entityType: 'UserApprovalRequest',
          entityId: request.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { userId: user.id },
        },
      });

      await this.uploads.attachTemporaryFiles(faceFileIds, user.id, UploadPurpose.FACE_REGISTRATION, tx);
      await this.uploads.attachTemporaryFiles(idCardFileIds, user.id, UploadPurpose.EMPLOYEE_DOCUMENT, tx);

      let regionId: string | null = null;
      if (dto.requestedDepartmentId) {
        const dept = await tx.department.findUnique({
          where: { id: dto.requestedDepartmentId },
          select: { branch: { select: { regionId: true } } }
        });
        if (dept?.branch?.regionId) {
          regionId = dept.branch.regionId;
        }
      }

      const admins = await tx.userRole.findMany({
        where: { role: { code: 'ADMIN' }, user: { accountStatus: 'ACTIVE', isActive: true, deletedAt: null } },
        select: { userId: true, scopeType: true, scopeId: true }
      });

      const notifyUserIds = new Set<string>();
      admins.forEach(ur => {
        if (ur.scopeType === 'GLOBAL' || !ur.scopeType) {
          notifyUserIds.add(ur.userId);
        } else if (ur.scopeType === 'REGION' && ur.scopeId === regionId) {
          notifyUserIds.add(ur.userId);
        }
      });

      if (dto.requestedDepartmentId) {
        const leaders = await tx.userRole.findMany({
          where: { 
            role: { code: 'LEADER' },
            scopeType: 'DEPARTMENT',
            scopeId: dto.requestedDepartmentId,
            user: { accountStatus: 'ACTIVE', isActive: true, deletedAt: null }
          },
          select: { userId: true }
        });
        leaders.forEach(l => notifyUserIds.add(l.userId));
      }

      let notifPayload: any = null;
      if (notifyUserIds.size > 0) {
        notifPayload = await this.notifications.createForUsers(tx, Array.from(notifyUserIds), {
          type: 'ACCOUNT_APPROVAL_REQUESTED',
          title: 'Yêu cầu đăng ký tài khoản mới',
          body: `Nhân viên ${dto.fullName} (SĐT: ${dto.phone}) vừa gửi yêu cầu tạo tài khoản mới. Vui lòng kiểm tra và xét duyệt.`,
          metadata: { approvalRequestId: request.id },
        });
      }

      return {
        id: user.id,
        userCode: user.userCode,
        approvalRequestId: request.id,
        accountStatus: user.accountStatus,
        approvalStatus: user.approvalStatus,
        notifPayload,
      };
    });

    if (result.notifPayload) {
      this.notifications.emitCreated(result.notifPayload);
    }

    if (dto.email) {
      this.emailService
        .sendRegistrationReceivedEmail(dto.email, dto.fullName, result.userCode)
        .catch((e) => {
          this.logger.error(`[AuthService] Failed to send registration received email to ${dto.email}`, e);
        });
    }

    return {
      id: result.id,
      userCode: result.userCode,
      approvalRequestId: result.approvalRequestId,
      accountStatus: result.accountStatus,
      approvalStatus: result.approvalStatus,
    };
  }

  async checkAvailability(dto: { phone?: string; email?: string; idCardNumber?: string }) {
    const duplicates: { phone?: boolean; email?: boolean; idCardNumber?: boolean } = {};

    const [existingPhone, existingEmail, existingCard] = await Promise.all([
      dto.phone ? this.prisma.user.findUnique({ where: { phone: dto.phone.trim() }, select: { id: true } }) : null,
      dto.email ? this.prisma.user.findUnique({ where: { email: dto.email.trim().toLowerCase() }, select: { id: true } }) : null,
      dto.idCardNumber ? this.prisma.employeeProfile.findUnique({ where: { idCardNumber: dto.idCardNumber.trim() }, select: { id: true } }) : null,
    ]);

    if (existingPhone) duplicates.phone = true;
    if (existingEmail) duplicates.email = true;
    if (existingCard) duplicates.idCardNumber = true;

    const isDuplicate = Boolean(duplicates.phone || duplicates.email || duplicates.idCardNumber);
    let message: string | undefined;

    if (isDuplicate) {
      if (duplicates.phone && duplicates.email) {
        message = 'Cả Số điện thoại và Email đều đã được đăng ký trên hệ thống. Vui lòng nhập lại thông tin khác.';
      } else if (duplicates.phone) {
        message = 'Số điện thoại này đã được đăng ký trên hệ thống. Vui lòng nhập số khác.';
      } else if (duplicates.email) {
        message = 'Email này đã được đăng ký trên hệ thống. Vui lòng nhập email khác.';
      } else if (duplicates.idCardNumber) {
        message = 'Số CCCD/CMND này đã tồn tại trên hệ thống. Vui lòng kiểm tra lại.';
      }
    }

    return {
      isAvailable: !isDuplicate,
      phoneDuplicate: Boolean(duplicates.phone),
      emailDuplicate: Boolean(duplicates.email),
      idCardDuplicate: Boolean(duplicates.idCardNumber),
      message,
    };
  }

  async login(dto: LoginDto, meta: RequestMeta) {
    const rawPhone = dto.phone?.trim();
    const phone =
      rawPhone && rawPhone.length === 2 && /^\d{2}$/.test(rawPhone)
        ? `03479410${rawPhone}`
        : rawPhone;
    const user = await this.prisma.user.findUnique({
      where: { phone },
      include: this.userInclude(),
    });
    if (!user) {
      // Dummy bcrypt compare to prevent timing attack (user enumeration)
      await bcrypt.compare(dto.password, '$2b$10$invalidhashfortimingequaliz');
      throw unauthorized('INVALID_CREDENTIALS', 'Số điện thoại hoặc mật khẩu không đúng');
    }

    const passwordOk = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordOk) throw unauthorized('INVALID_CREDENTIALS', 'Số điện thoại hoặc mật khẩu không đúng');
    if (user.approvalStatus === ApprovalStatus.PENDING) {
      throw unauthorized('ACCOUNT_PENDING_APPROVAL', 'Tài khoản đang chờ duyệt');
    }
    if (user.approvalStatus === ApprovalStatus.REJECTED) {
      throw unauthorized('ACCOUNT_REJECTED', 'Tài khoản đã bị từ chối');
    }
    const isDeletionPending = Boolean((user as any).deletionScheduledAt);
    if (user.accountStatus === AccountStatus.SUSPENDED && !isDeletionPending) {
      throw unauthorized('ACCOUNT_SUSPENDED', 'Tài khoản đã bị tạm khóa');
    }
    if (!user.isActive && !isDeletionPending && (user.accountStatus as string) !== 'DEACTIVATED_30_DAYS') {
      throw unauthorized('ACCOUNT_INACTIVE', 'Tài khoản chưa hoạt động');
    }

    const tokens = await this.createTokens(user.id, meta, true);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return {
      ...tokens,
      user: this.toAuthUser(user),
    };
  }

  async refresh(dto: RefreshDto) {
    const secret = this.config.getOrThrow<string>('jwt.refreshSecret');
    const payload = await this.verifyRefreshToken(dto.refreshToken, secret);
    const session = await this.prisma.refreshSession.findUnique({
      where: { id: payload.sessionId },
    });
    
    // Check if session is completely invalid
    if (!session || session.expiresAt <= new Date()) {
      throw unauthorized('REFRESH_TOKEN_REVOKED', 'Refresh token không hợp lệ hoặc đã bị thu hồi');
    }

    // Grace period for concurrent refreshes (Race condition fix)
    // If the token was revoked within the last 60 seconds, we still allow it to refresh
    if (session.revokedAt) {
      const timeSinceRevoked = Date.now() - session.revokedAt.getTime();
      if (timeSinceRevoked > 60000) {
        throw unauthorized('REFRESH_TOKEN_REVOKED', 'Refresh token không hợp lệ hoặc đã bị thu hồi');
      }
    }

    const match = await bcrypt.compare(dto.refreshToken, session.tokenHash);
    if (!match) throw unauthorized('REFRESH_TOKEN_REVOKED', 'Refresh token không hợp lệ hoặc đã bị thu hồi');

    await this.prisma.refreshSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    return this.createTokens(session.userId, {});
  }

  async logout(dto: LogoutDto) {
    const secret = this.config.getOrThrow<string>('jwt.refreshSecret');
    const payload = await this.verifyRefreshToken(dto.refreshToken, secret);
    await this.prisma.refreshSession.updateMany({
      where: { id: payload.sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    // Revoke device tokens so they don't receive push notifications after logout
    await this.prisma.deviceToken.updateMany({
      where: { userId: payload.sub, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { revoked: true };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: this.userInclude(),
    });
    if (!user) throw unauthorized('USER_NOT_FOUND', 'Người dùng không tồn tại');
    return this.toAuthUser(user);
  }

  async changePassword(userId: string, dto: ChangePasswordDto, actor: AuthenticatedUser) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw unauthorized('USER_NOT_FOUND', 'Người dùng không tồn tại');

    const match = await bcrypt.compare(dto.oldPassword, user.passwordHash);
    if (!match) {
      throw badRequest('INVALID_PASSWORD', 'Mật khẩu cũ không chính xác');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });

    await this.prisma.auditLog.create({
      data: {
        actorUserId: actor.userId,
        action: 'auth.password.change',
        entityType: 'User',
        entityId: userId,
      },
    });
    return { success: true };
  }

  async buildPayload(userId: string): Promise<TokenPayload> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });
    const permissions = new Set<string>();
    const roles = new Set<string>();
    const scopes: TokenPayload['scopes'] = [];
    for (const userRole of user.roles) {
      roles.add(userRole.role.code);
      scopes.push({
        role: userRole.role.code,
        scopeType: userRole.scopeType,
        scopeId: userRole.scopeId,
      });
      userRole.role.permissions.forEach((item) => permissions.add(item.permission.code));
    }
    if (
      roles.has('ACCOUNTANT') ||
      roles.has('ACCOUNTANT_LEAD') ||
      roles.has('ACCOUNTANT_PAYROLL') ||
      roles.has('ACCOUNTANT_TAX') ||
      roles.has('ACCOUNTANT_GENERAL') ||
      [...roles].some((r) => r.startsWith('ACCOUNTANT') || r.includes('ACCOUNTANT') || r.includes('FINANCE') || r.includes('CFO'))
    ) {
      permissions.add('user.read');
      permissions.add('employee.read');
      if (roles.has('ACCOUNTANT_PAYROLL') || roles.has('ACCOUNTANT_LEAD')) {
        permissions.add('contract.sign_company');
        permissions.add('contract.read_all');
        permissions.add('employee.request.read_financial');
      }
    }
    // Mọi nhân sự và trưởng phòng đều có quyền tạo và xem đơn của chính mình
    permissions.add('employee.request');
    permissions.add('leave.request');
    permissions.add('overtime.request');
    permissions.add('shift.read');
    permissions.add('shift.swap');
    permissions.add('shift.register');
    permissions.add('attendance.read');
    if (roles.has('LEADER') || scopes.some((s) => s.role === 'LEADER')) {
      permissions.add('contract.read_department');
    }
    return {
      sub: user.id,
      userId: user.id,
      roles: [...roles],
      permissions: [...permissions],
      scopes,
    };
  }

  private async createTokens(userId: string, meta: RequestMeta, isLogin: boolean = false) {
    const payload = await this.buildPayload(userId);
    const platform = detectClientPlatform(meta);
    
    if (isLogin) {
      if (platform === 'MOBILE') {
        // MOBILE POLICY: Chỉ cho phép 1 thiết bị điện thoại đăng nhập tại 1 thời điểm.
        // Khi đăng nhập trên máy điện thoại khác:
        // 1. Tìm các refreshSession của Mobile cũ thuộc user này để thu hồi
        const activeMobileSessions = await this.prisma.refreshSession.findMany({
          where: {
            userId,
            revokedAt: null,
            OR: [
              { deviceId: { startsWith: 'mobile_' } },
              { userAgent: { startsWith: '[MOBILE]' } },
              { userAgent: { contains: 'dart', mode: 'insensitive' } },
              { userAgent: { contains: 'flutter', mode: 'insensitive' } },
              { userAgent: { contains: 'okhttp', mode: 'insensitive' } },
              { userAgent: { contains: 'reactnative', mode: 'insensitive' } },
              { userAgent: { contains: 'expo', mode: 'insensitive' } },
              { userAgent: { contains: 'mobile-app', mode: 'insensitive' } },
              { userAgent: { contains: 'cfnetwork', mode: 'insensitive' } },
            ],
          },
        });

        if (activeMobileSessions.length > 0) {
          await this.prisma.refreshSession.updateMany({
            where: { id: { in: activeMobileSessions.map((s) => s.id) } },
            data: { revokedAt: new Date() },
          });
        }

        // Thu hồi push notification token của mobile cũ nếu khác deviceId
        await this.prisma.deviceToken.updateMany({
          where: {
            userId,
            revokedAt: null,
            platform: { in: [DevicePlatform.IOS, DevicePlatform.ANDROID] },
            ...(meta.deviceId ? { deviceId: { not: meta.deviceId } } : {}),
          },
          data: { revokedAt: new Date() },
        });

        // Bắn force logout cho thiết bị mobile cũ (phiên Web không bị ảnh hưởng)
        this.realtime.emitToUser(userId, 'auth:force_logout', {
          platform: 'mobile',
          reason: 'LOGGED_IN_FROM_ANOTHER_DEVICE',
          revokedSessionIds: activeMobileSessions.map((s) => s.id),
        });
      } else {
        // WEB POLICY: Đăng nhập bao nhiêu máy/trình duyệt cũng được (Multi-session allowed).
        // Không thu hồi các phiên Web khác.
        // Không thu hồi phiên Mobile.
        // Không kích hoạt sự kiện auth:force_logout làm văng web khác.
      }
    }

    const accessSecret = this.config.getOrThrow<string>('jwt.accessSecret');
    const refreshSecret = this.config.getOrThrow<string>('jwt.refreshSecret');
    const accessExpiresIn = this.config.get<string>('jwt.accessExpiresIn') ?? '15m';
    const refreshExpiresIn = this.config.get<string>('jwt.refreshExpiresIn') ?? '30d';
    const refreshDays = this.parseRefreshDays(this.config.get<string>('jwt.refreshExpiresIn') ?? '30d');
    
    const userAgentToStore = platform === 'MOBILE'
      ? (meta.userAgent ? (meta.userAgent.startsWith('[MOBILE]') ? meta.userAgent : `[MOBILE] ${meta.userAgent}`) : '[MOBILE]')
      : (meta.userAgent || '[WEB]');

    const session = await this.prisma.refreshSession.create({
      data: {
        userId,
        tokenHash: 'pending_' + Date.now() + '_' + Math.random().toString(36).substring(2),
        expiresAt: new Date(Date.now() + refreshDays * 24 * 60 * 60 * 1000),
        ipAddress: meta.ipAddress,
        userAgent: userAgentToStore,
        deviceId: meta.deviceId || (platform === 'MOBILE' ? `mobile_${randomUUID()}` : null),
      },
    });
    const accessToken = await this.jwtService.signAsync(payload, {
      secret: accessSecret,
      expiresIn: accessExpiresIn as JwtSignOptions['expiresIn'],
    });
    const refreshToken = await this.jwtService.signAsync(
      { sub: userId, sessionId: session.id },
      { secret: refreshSecret, expiresIn: refreshExpiresIn as JwtSignOptions['expiresIn'] },
    );
    await this.prisma.refreshSession.update({
      where: { id: session.id },
      data: { tokenHash: await bcrypt.hash(refreshToken, 12) },
    });

    return { accessToken, refreshToken };
  }

  private assertRequiredFaceImages(poses: FacePoseType[]): void {
    if (new Set(poses).size !== 3) {
      throw badRequest('INVALID_FACE_IMAGES', 'Ảnh khuôn mặt phải gồm đúng FRONT, LEFT, RIGHT');
    }
    for (const pose of [FacePoseType.FRONT, FacePoseType.LEFT, FacePoseType.RIGHT]) {
      if (!poses.includes(pose)) {
        throw badRequest(`MISSING_FACE_${pose}`, `Thiếu ảnh khuôn mặt ${pose}`);
      }
    }
  }

  private async verifyRefreshToken(token: string, secret: string): Promise<{ sub: string; sessionId: string }> {
    try {
      return await this.jwtService.verifyAsync<{ sub: string; sessionId: string }>(token, { secret });
    } catch {
      throw unauthorized('REFRESH_TOKEN_INVALID', 'Refresh token không hợp lệ');
    }
  }

  private parseRefreshDays(value: string): number {
    const match = value.match(/^(\d+)d$/);
    return match ? Number(match[1]) : 30;
  }

  private userInclude() {
    return {
      profile: { include: { position: true } },
      faceProfile: { include: { images: true } },
      roles: {
        include: {
          role: {
            include: {
              permissions: { include: { permission: true } },
            },
          },
        },
      },
      departmentLinks: {
        where: { leftAt: null, isPrimary: true },
        include: { department: { include: { branch: true } }, position: true },
      },
    } satisfies Prisma.UserInclude;
  }

  private toAuthUser(user: Prisma.UserGetPayload<{ include: ReturnType<AuthService['userInclude']> }>) {
    const permissions = new Set<string>();
    const scopes: Array<{ role: string; scopeType: string; scopeId: string | null }> = [];
    const roles = user.roles.map((userRole) => {
      userRole.role.permissions.forEach((item) => permissions.add(item.permission.code));
      scopes.push({
        role: userRole.role.code,
        scopeType: userRole.scopeType,
        scopeId: userRole.scopeId,
      });
      return userRole.role.code;
    });
    if (
      roles.includes('ACCOUNTANT') ||
      roles.includes('ACCOUNTANT_LEAD') ||
      roles.includes('ACCOUNTANT_PAYROLL') ||
      roles.includes('ACCOUNTANT_TAX') ||
      roles.includes('ACCOUNTANT_GENERAL') ||
      roles.some((r) => r.startsWith('ACCOUNTANT') || r.includes('ACCOUNTANT') || r.includes('FINANCE') || r.includes('CFO'))
    ) {
      permissions.add('user.read');
      permissions.add('employee.read');
      if (roles.includes('ACCOUNTANT_PAYROLL') || roles.includes('ACCOUNTANT_LEAD')) {
        permissions.add('contract.sign_company');
        permissions.add('contract.read_all');
        permissions.add('employee.request.read_financial');
      }
    }
    permissions.add('employee.request');
    permissions.add('leave.request');
    permissions.add('overtime.request');
    if (roles.includes('LEADER') || scopes.some((s) => s.role === 'LEADER')) {
      permissions.add('contract.read_department');
    }
    const primaryDepartment = user.departmentLinks[0];
    const deptName = (primaryDepartment?.department?.name ?? '').toLowerCase();
    const deptCode = (primaryDepartment?.department?.code ?? '').toLowerCase();
    const isHRDept = deptName.includes('nhân sự') || deptName.includes('hr') || deptCode.includes('hcns');
    if (isHRDept && !roles.includes('HR')) {
      roles.push('HR');
      scopes.push({ role: 'HR', scopeType: 'GLOBAL' as any, scopeId: null });
    }
    return {
      id: user.id,
      userCode: user.userCode,
      fullName: user.profile?.fullName ?? '',
      phone: user.phone,
      email: user.email,
      avatarUrl: user.profile?.avatarUrl,
      idCardNumber: user.profile?.idCardNumber ?? null,
      idCardFrontUrl: user.profile?.idCardFrontUrl ?? null,
      idCardBackUrl: user.profile?.idCardBackUrl ?? null,
      joinDate: user.profile?.joinDate ? user.profile.joinDate.toISOString() : (primaryDepartment?.joinedAt ? primaryDepartment.joinedAt.toISOString() : user.createdAt.toISOString()),
      createdAt: user.createdAt.toISOString(),
      roles,
      permissions: [...permissions],
      scopes,
      department: primaryDepartment?.department ?? null,
      position: user.profile?.position ?? primaryDepartment?.position ?? null,
      hasFaceData: Boolean(user.faceProfile?.images.length),
      accountStatus: user.accountStatus,
      approvalStatus: user.approvalStatus,
      isActive: user.isActive,
      currentLevelNumber: user.profile?.currentLevelNumber ?? 1,
      isRewardVaultEnabled: Boolean((user as any).isRewardVaultEnabled),
      deletionScheduledAt: (user as any).deletionScheduledAt ? (user as any).deletionScheduledAt.toISOString() : null,
    };
  }

  async requestOtp(dto: RequestOtpDto, meta: RequestMeta) {
    if (!dto.phone && !dto.email) {
      throw badRequest('INVALID_INPUT', 'Vui lòng cung cấp số điện thoại hoặc email.');
    }

    const whereClause = dto.email ? { email: dto.email } : { phone: dto.phone! };
    const user = await this.prisma.user.findUnique({
      where: whereClause,
      include: { profile: true },
    });

    const recentRequestsWhere = dto.email ? { email: dto.email } : { phone: dto.phone! };
    
    // Check rate limits: 3 reqs / 15 mins, 5 reqs / 1 hr for this identifier.
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000);
    const oneMinAgo = new Date(Date.now() - 60 * 1000);

    const recentRequests = await this.prisma.otpToken.findMany({
      where: { ...recentRequestsWhere, createdAt: { gte: oneHourAgo } },
      orderBy: { createdAt: 'desc' },
    });

    if (recentRequests.length >= 5) {
      throw badRequest('RATE_LIMIT_EXCEEDED', 'Bạn đã yêu cầu quá số lần cho phép trong 1 giờ. Vui lòng thử lại sau.');
    }
    const recent15Mins = recentRequests.filter((r) => r.createdAt >= fifteenMinsAgo);
    if (recent15Mins.length >= 3) {
      throw badRequest('RATE_LIMIT_EXCEEDED', 'Bạn đã yêu cầu quá số lần cho phép trong 15 phút. Vui lòng thử lại sau.');
    }
    if (recentRequests.length > 0 && recentRequests[0].createdAt >= oneMinAgo) {
      throw badRequest('RATE_LIMIT_EXCEEDED', 'Vui lòng đợi 60 giây trước khi yêu cầu lại.');
    }

    if (!user) {
      // Simulate bcrypt delay and network delay to prevent timing attacks
      await bcrypt.hash('dummy_otp', 12);
      await new Promise(resolve => setTimeout(resolve, 300));
      return { message: 'Nếu thông tin này được đăng ký trong hệ thống, mã OTP sẽ được gửi tới bạn.' };
    }

    // Invalidate old OTPs and reset tokens for this identifier
    await this.prisma.otpToken.updateMany({
      where: { 
        ...recentRequestsWhere, 
        OR: [
          { isUsed: false, expiresAt: { gt: new Date() } },
          { resetExpireAt: { gt: new Date() } }
        ]
      },
      data: { isUsed: true, resetToken: null, resetExpireAt: null },
    });

    const otpCode = randomInt(100000, 999999).toString();
    const otpHash = await bcrypt.hash(otpCode, 12);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

    await this.prisma.otpToken.create({
      data: {
        userId: user.id,
        phone: dto.phone,
        email: dto.email,
        otpHash,
        expiresAt,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
    });

    if (dto.email && user.email) {
      // Send Email
      await this.emailService.sendPasswordResetOtpEmail(
        user.email,
        otpCode,
        user.profile?.fullName || 'Người dùng'
      );
    } else if (dto.phone && user.phone) {
      // Send SMS
      const smsContent = `[MovieLegend HRM] Ma xac thuc cua ban la: ${otpCode}. Ma co hieu luc trong 5 phut. Khong chia se ma nay cho bat ky ai.`;
      const smsSuccess = await this.httpSms.sendSms(dto.phone, smsContent);
      
      if (!smsSuccess) {
        // Do not throw error to client to prevent account enumeration. Log internally instead.
        this.logger.error(`Failed to send SMS to ${dto.phone} but returning generic success response.`);
      }
    }

    return { message: 'Nếu thông tin này được đăng ký trong hệ thống, mã OTP sẽ được gửi tới bạn.' };
  }

  async verifyOtp(dto: VerifyOtpDto, meta: RequestMeta) {
    if (!dto.phone && !dto.email) {
      throw badRequest('INVALID_INPUT', 'Vui lòng cung cấp số điện thoại hoặc email.');
    }

    const whereClause = dto.email ? { email: dto.email } : { phone: dto.phone! };
    
    const otpToken = await this.prisma.otpToken.findFirst({
      where: { ...whereClause, isUsed: false, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });

    if (!otpToken) {
      throw badRequest('INVALID_OTP', 'Mã xác thực không hợp lệ hoặc đã hết hạn.');
    }
    if (otpToken.attempts >= 5) {
      await this.prisma.otpToken.update({ where: { id: otpToken.id }, data: { isUsed: true } });
      throw badRequest('INVALID_OTP', 'Mã xác thực đã hết hạn. Vui lòng yêu cầu mã mới.');
    }

    const isValid = await bcrypt.compare(dto.otp, otpToken.otpHash);
    if (!isValid) {
      await this.prisma.otpToken.update({
        where: { id: otpToken.id },
        data: { attempts: { increment: 1 } },
      });
      throw badRequest('INVALID_OTP', 'Mã xác thực không hợp lệ.');
    }

    // OTP is valid. Issue reset token.
    const resetToken = randomUUID();
    const resetTokenHash = createHash('sha256').update(resetToken).digest('hex');
    const resetExpireAt = new Date(Date.now() + 10 * 60 * 1000); // 10 mins

    await this.prisma.otpToken.update({
      where: { id: otpToken.id },
      data: { isUsed: true, resetToken: resetTokenHash, resetExpireAt },
    });

    return { resetToken, message: 'Xác minh thành công. Vui lòng đặt lại mật khẩu.' };
  }

  async resetPassword(dto: ResetPasswordDto, meta: RequestMeta) {
    if (dto.newPassword.length < 6) {
      throw badRequest('INVALID_PASSWORD', 'Mật khẩu phải có ít nhất 6 ký tự.');
    }
    const resetTokenHash = createHash('sha256').update(dto.resetToken).digest('hex');

    const otpToken = await this.prisma.otpToken.findUnique({
      where: { resetToken: resetTokenHash },
    });

    if (!otpToken || !otpToken.resetExpireAt || otpToken.resetExpireAt < new Date()) {
      throw badRequest('INVALID_TOKEN', 'Phiên đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);

    await this.prisma.$transaction(async (tx) => {
      // ATOMIC CLAIM: Try to set resetToken to null ONLY IF it is still resetTokenHash
      const updatedToken = await tx.otpToken.updateMany({
        where: { id: otpToken.id, resetToken: resetTokenHash },
        data: { resetToken: null, resetExpireAt: null },
      });

      if (updatedToken.count === 0) {
        throw badRequest('INVALID_TOKEN', 'Phiên đặt lại mật khẩu không hợp lệ hoặc đã được sử dụng.');
      }

      await tx.user.update({
        where: { id: otpToken.userId },
        data: { passwordHash },
      });
      
      // Revoke all refresh sessions
      await tx.refreshSession.deleteMany({
        where: { userId: otpToken.userId },
      });
    });

    return { message: 'Đặt lại mật khẩu thành công.' };
  }

  async cancelAccountDeletion(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw notFound('USER_NOT_FOUND', 'Người dùng không tồn tại');

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          accountStatus: AccountStatus.ACTIVE,
          isActive: true,
          deletionScheduledAt: null,
        } as any,
      });

      // Update any pending ACCOUNT_DELETION request to CANCELLED
      await tx.employeeRequest.updateMany({
        where: { userId, type: 'ACCOUNT_DELETION' as any, status: EmployeeRequestStatus.APPROVED },
        data: { status: EmployeeRequestStatus.CANCELLED },
      });

      // If this user was an ADMIN who initiated adminSelfDelete, revoke the ADMIN role granted to successor(s)
      const userAdminRole = await tx.userRole.findFirst({
        where: { userId, role: { code: 'ADMIN' } },
      });
      if (userAdminRole) {
        // Find recent ADMIN roles granted to successors during self-delete and revert if current admin has restored their account
        const recentSelfDeleteHistory = await tx.auditLog.findFirst({
          where: { actorUserId: userId, action: 'ADMIN_SELF_DELETE_INITIATED' },
          orderBy: { createdAt: 'desc' },
        });
        if (recentSelfDeleteHistory?.entityId) {
          const successorUserId = recentSelfDeleteHistory.entityId;
          const adminRole = await tx.role.findUnique({ where: { code: 'ADMIN' } });
          if (adminRole) {
            await tx.userRole.deleteMany({
              where: { userId: successorUserId, roleId: adminRole.id },
            });
            // Force logout successor so their token updates
            this.realtime.emitToUser(successorUserId, 'auth:force_logout', { reason: 'ROLE_REVOKED' });
          }
        }
      }
    });

    return { message: 'Đã hủy yêu cầu xóa tài khoản thành công. Tài khoản của bạn đã hoạt động trở lại!' };
  }

  async adminSelfDelete(currentAdminUserId: string, targetSuccessorUserId?: string, passwordConfirm?: string) {
    const currentAdmin = await this.prisma.user.findUnique({ where: { id: currentAdminUserId } });
    if (!currentAdmin) throw notFound('USER_NOT_FOUND', 'Tài khoản không tồn tại');

    if (passwordConfirm) {
      const match = await bcrypt.compare(passwordConfirm, currentAdmin.passwordHash);
      if (!match) throw badRequest('INVALID_PASSWORD', 'Mật khẩu xác nhận không chính xác');
    }

    const scheduledDate = new Date();
    scheduledDate.setDate(scheduledDate.getDate() + 30);

    await this.prisma.$transaction(async (tx) => {
      // 1. If a successor was chosen, upgrade successor to ADMIN role immediately
      if (targetSuccessorUserId) {
        const adminRole = await tx.role.findUnique({ where: { code: 'ADMIN' } });
        if (adminRole) {
          const existingRole = await tx.userRole.findFirst({
            where: { userId: targetSuccessorUserId, roleId: adminRole.id },
          });
          if (!existingRole) {
            await tx.userRole.create({
              data: { userId: targetSuccessorUserId, roleId: adminRole.id },
            });
          }
        }
      }

      // 2. Put current admin in 30-day grace period
      await tx.user.update({
        where: { id: currentAdminUserId },
        data: {
          accountStatus: AccountStatus.SUSPENDED,
          deletionScheduledAt: scheduledDate,
          isActive: false,
        } as any,
      });

      // 3. Log audit entry for tracking successor user id
      await tx.auditLog.create({
        data: {
          actorUserId: currentAdminUserId,
          action: 'ADMIN_SELF_DELETE_INITIATED',
          entityType: 'User',
          entityId: targetSuccessorUserId || currentAdminUserId,
        },
      });

      // 4. Revoke all refresh sessions for current admin so they get logged out
      await tx.refreshSession.deleteMany({
        where: { userId: currentAdminUserId },
      });
    });

    return { message: 'Bàn giao quyền Quản trị viên và đăng ký hủy tài khoản thành công. Tài khoản sẽ được chuyển vào mốc 30 ngày khôi phục.' };
  }
}

