import { Injectable } from '@nestjs/common';
import {
  AttendanceAdjustmentStatus,
  AttendanceStatus,
  AttendanceVerificationType,
  EmployeeRequestStatus,
  EmployeeRequestType,
  NotificationType,
  Prisma,
  UploadedFileStatus,
  UploadPurpose,
} from '@prisma/client';
import { Cron } from '@nestjs/schedule';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { badRequest, conflict, forbidden, notFound } from '../../common/utils/error.util';
import { PrismaService } from '../../database/prisma.service';
import { FaceVerificationService } from '../face/services/face-verification.service';
import { DepartmentScopeService } from '../phase2-policy/department-scope.service';
import { BusinessTimeService } from '../time/business-time.service';
import { StorageService } from '../storage/storage.service';
import { UploadsService, recentAttendanceBufferCache } from '../uploads/uploads.service';
import { ImageProcessingService } from '../uploads/image-processing.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  AttendanceQueryDto,
  CheckInDto,
  CheckOutDto,
  CreateAttendanceAdjustmentDto,
  CreateAttendanceLocationDto,
  CreateWifiConfigDto,
  ImportTimesheetDto,
  TimesheetQueryDto,
  TrackLocationDto,
  UpdateAttendanceLocationDto,
  UploadTimesheetImageDto,
} from './dto/attendance.dto';

/**
 * Bảng quy định xử phạt đi muộn (Ban hành nội bộ Movie Legend):
 * - Từ 1 - 5 phút: Không bị phạt (Có sự xác nhận của trưởng bộ phận)
 * - Từ 6 - 20 phút: 50.000 đồng
 * - Từ 21 - 30 phút: 80.000 đồng
 * - Từ 31 - 40 phút: 100.000 đồng
 * - Từ 41 - 120 phút: 130.000 đồng
 * - Trên 120 phút: 300.000 đồng (Lập biên bản)
 */
export function calculateCompanyLatePenalty(lateMinutes: number): { amount: number; level: number } {
  if (!lateMinutes || lateMinutes <= 5) {
    return { amount: 0, level: 0 };
  }
  if (lateMinutes <= 20) {
    return { amount: 50000, level: 1 };
  }
  if (lateMinutes <= 30) {
    return { amount: 80000, level: 2 };
  }
  if (lateMinutes <= 40) {
    return { amount: 100000, level: 3 };
  }
  if (lateMinutes <= 120) {
    return { amount: 130000, level: 4 };
  }
  return { amount: 300000, level: 5 };
}

/**
 * Các ngày đóng tạm quy định tối thiểu 4h50p (290 phút) cho phòng Live.
 * Tự động mở lại bình thường từ thứ Hai tuần tới (2026-12-21).
 */
export function isLiveMinExemptDate(dateStr: string): boolean {
  return dateStr === '2026-12-14' || (dateStr >= '2026-12-17' && dateStr <= '2026-12-20');
}

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: DepartmentScopeService,
    private readonly faceVerification: FaceVerificationService,
    private readonly imageProcessing: ImageProcessingService,
    private readonly storage: StorageService,
    private readonly uploads: UploadsService,
    private readonly notifications: NotificationsService,
    private readonly businessTime: BusinessTimeService = new BusinessTimeService(),
  ) { }



  async checkIn(dto: CheckInDto, actor: AuthenticatedUser, ip: string) {
    const now = new Date();

    // 0. Xác định phòng ban của nhân sự
    const memberships = await this.prisma.departmentMember.findMany({
      where: { userId: actor.userId, leftAt: null },
      include: { department: true }
    });
    if (!memberships.length) throw badRequest('NO_DEPARTMENT', 'Chưa xác định được phòng ban');

    // Ưu tiên nếu nhân viên thuộc phòng Live thì áp dụng phòng Live, ngược lại dùng phòng chính (isPrimary)
    const liveMembership = memberships.find((m) =>
      Boolean(
        (m.department?.name && m.department.name.toLowerCase().includes('live')) ||
        (m.department?.code && m.department.code.toLowerCase().includes('live'))
      )
    );
    const primaryMembership = memberships.find((m) => m.isPrimary) || memberships[0];
    const targetDept = liveMembership ? liveMembership.department : primaryMembership.department;
    let targetDepartmentId = targetDept?.id || '';

    const isLiveDepartment = Boolean(
      (targetDept?.name && targetDept.name.toLowerCase().includes('live')) ||
      (targetDept?.code && targetDept.code.toLowerCase().includes('live'))
    );

    const isAccountingDepartment = Boolean(
      memberships.some((m) => {
        const dName = (m.department?.name || '').toLowerCase();
        const dCode = (m.department?.code || '').toLowerCase();
        return (
          dName.includes('kế toán') ||
          dName.includes('ke toan') ||
          dName.includes('accounting') ||
          dCode.includes('ketoan') ||
          dCode.includes('accounting') ||
          dCode.includes('kt')
        );
      }) ||
      actor.roles.some((r) => {
        const role = (r || '').toLowerCase();
        return role.includes('accountant') || role.includes('ketoan');
      })
    );

    // Ngày công xác định theo ngày check-in thực tế (Asia/Ho_Chi_Minh). Qua 0h thuộc ngày hôm sau.
    const todayVnStr = this.businessTime.businessDateString(now);
    const workDate = isLiveDepartment
      ? this.businessTime.startOfBusinessDate(todayVnStr)
      : this.businessTime.startOfBusinessDate(dto.workDate || todayVnStr);

    let isUnplannedOt = false;
    let lateMinutes = 0;
    let latePenaltyLevel: number | null = null;
    let latePenaltyAmount: number | null = null;
    let latePenaltyWorkDays: number | null = null;
    let assignment: any = null;

    // 1. Kiểm tra xem có ca/lượt nào đang mở (chưa checkout) không
    const openRecord = await this.prisma.attendanceRecord.findFirst({
      where: {
        userId: actor.userId,
        status: { in: [AttendanceStatus.CHECKED_IN, AttendanceStatus.ADJUSTED] },
        checkOutAt: null,
      },
      orderBy: { checkInAt: 'desc' }
    });
    if (openRecord) {
      const isSameWorkDate = openRecord.workDate.toISOString().slice(0, 10) === workDate.toISOString().slice(0, 10);
      if (!isSameWorkDate) {
        // Ca mở của ngày hôm trước bị quên check-out -> Tự động đóng ca cũ thành MISSING (0 công) để nhân viên vào ca hôm nay bình thường
        await this.prisma.attendanceRecord.updateMany({
          where: {
            userId: actor.userId,
            status: { in: [AttendanceStatus.CHECKED_IN, AttendanceStatus.ADJUSTED] },
            checkOutAt: null,
            workDate: { lt: workDate },
          },
          data: {
            status: AttendanceStatus.MISSING,
            notes: 'Tự động đóng ca ngày trước do nhân viên quên check-out khi vào ca mới hôm nay (0 công)',
          },
        });
      } else {
        // Nhân viên đang có ca mở trong cùng ngày hôm nay:
        const diffMinutes = Math.floor((now.getTime() - openRecord.checkInAt.getTime()) / 60000);
        if (diffMinutes < 2) {
          // Tránh spam/double-click nhiều lần liên tục sát nhau: trả về bản ghi hiện tại
          return this.prisma.attendanceRecord.findUnique({
            where: { id: openRecord.id },
            include: this.attendanceInclude(),
          });
        }
        // RIÊNG ĐỐI VỚI PHÒNG KẾ TOÁN (hoặc vai trò Kế toán):
        // Do giao diện Mobile AccountantDashboard bị điều hướng nhầm nút "Ra ca" sang màn hình check-in,
        // Backend tự động chuyển tiếp thành Check-out để kế toán ra ca bình thường mà không cần build lại app mobile.
        if (isAccountingDepartment) {
          return this.checkOut(dto as CheckOutDto, actor, ip);
        }

        // Các phòng ban khác: Giữ nguyên quy tắc chặn và yêu cầu check-out ca trước
        throw conflict('ALREADY_CHECKED_IN', 'Bạn đang có một ca/lượt làm việc chưa check-out. Vui lòng check-out ca trước rồi mới được check-in ca mới!');
      }
    }

    // 1. Tìm ca làm việc trong ngày (ưu tiên assignment đã được phân công)
    assignment = await this.prisma.shiftAssignment.findFirst({
      where: { userId: actor.userId, workDate },
      include: { shift: true },
      orderBy: { createdAt: 'desc' }
    });

    if (isLiveDepartment && !assignment) {
      // ĐẶC THÙ PHÒNG LIVE KHI KHÔNG ĐƯỢC PHÂN CA CỤ THỂ: check-in tự do nhiều lượt, không áp dụng phạt đi muộn
      assignment = null;
      isUnplannedOt = false;
      lateMinutes = 0;
      latePenaltyLevel = null;
      latePenaltyAmount = null;
      latePenaltyWorkDays = null;
    } else {
      if (assignment) {
        if (!assignment.shift.isActive || assignment.shift.deletedAt) {
          throw badRequest('SHIFT_INACTIVE', 'Ca làm đã bị vô hiệu hóa');
        }

        // Kiem tra xem da co check-in cho ca nay chua
        const existing = await this.prisma.attendanceRecord.findFirst({
          where: { userId: actor.userId, shiftAssignmentId: assignment.id },
          orderBy: { createdAt: 'desc' }
        });

        if (existing) {
          if (existing.status === AttendanceStatus.CHECKED_IN || !existing.checkOutAt) {
            throw conflict('ALREADY_CHECKED_IN', 'Bạn đang trong một ca chưa check-out');
          } else {
            // Da hoan thanh ca nay, day la OT
            isUnplannedOt = true;
            assignment = null;
          }
        } else {
          // Tinh toan di muon
          const shiftStartStr = assignment.shift.startTime; // e.g., "09:00:00"
          const [sh, sm] = shiftStartStr.split(':').map(Number);
          const shiftStartDateTime = new Date(workDate);
          shiftStartDateTime.setHours(sh || 0, sm || 0, 0, 0);

          if (now > shiftStartDateTime) {
            lateMinutes = Math.floor((now.getTime() - shiftStartDateTime.getTime()) / 60000);

            if (lateMinutes > 0) {
              const penalty = calculateCompanyLatePenalty(lateMinutes);
              latePenaltyLevel = penalty.level;
              latePenaltyAmount = penalty.amount;
              latePenaltyWorkDays = 1;

              // Nếu có đơn xin phép trễ (LeaveRequest) được APPROVED trong ngày:
              if (latePenaltyLevel > 0) {
                const approvedLeave = await this.prisma.leaveRequest.findFirst({
                  where: {
                    userId: actor.userId,
                    status: 'APPROVED',
                    startDate: { lte: workDate },
                    endDate:   { gte: workDate },
                  },
                });
                if (approvedLeave) {
                  latePenaltyLevel = null;
                  latePenaltyAmount = null;
                  latePenaltyWorkDays = null;
                }
              }
            }
          }
        }
      } else {
        // Khong tim thay ca nao -> OT
        isUnplannedOt = true;
      }

      if (assignment?.departmentId) {
        targetDepartmentId = assignment.departmentId;
      }
    }

    let photo = dto.photoFileId ? await this.validateAttendancePhoto(dto.photoFileId, actor.userId) : null;
    let faceImage = photo?.fileUrl ?? dto.faceImage;
    if (!faceImage && !dto.photoBase64) throw badRequest('ATTENDANCE_PHOTO_REQUIRED', 'Cần ảnh chấm công');

    const location = await this.findAllowedLocation(targetDepartmentId, dto.latitude, dto.longitude);

    // Bỏ qua kiểm tra Wi-Fi / IP, giữ nguyên kiểm tra vị trí địa lý (GPS) và nhận diện khuôn mặt
    // await this.assertIpAllowed(actor, location, ip, dto.wifiSsid);
    // await this.assertWifiAllowed(targetDepartmentId, dto.wifiSsid, dto.wifiBssid);

    let photoBuffer: Buffer | undefined;
    if (dto.photoFileId && recentAttendanceBufferCache.has(dto.photoFileId)) {
      photoBuffer = recentAttendanceBufferCache.get(dto.photoFileId)!.buffer;
    } else if (dto.photoBase64 && !photo) {
      photoBuffer = Buffer.from(dto.photoBase64, 'base64');
    }

    const face = await this.faceVerification.verifyAttendanceFace({
      userId: actor.userId,
      image: faceImage,
      storageKey: photo?.storageKey,
      imageBuffer: photoBuffer,
    });
    if (!face.matched) {
      throw badRequest('FACE_VERIFICATION_FAILED', face.reason ?? 'Xac minh khuon mat khong thanh cong');
    }

    let finalPhotoId = photo?.id;
    if (photoBuffer && !photo) {
      const uploadedFile = await this.uploads.uploadFromBuffer(
        photoBuffer,
        'attendance.jpg',
        'image/jpeg',
        UploadPurpose.ATTENDANCE,
        actor.userId
      );
      finalPhotoId = uploadedFile.fileId;
      photo = await this.prisma.uploadedFile.findUnique({ where: { id: finalPhotoId } });
    }

    if (photo) {
      this.applyWatermarkInBackground(photo, actor.userId, dto.latitude, dto.longitude);
    }

    return this.prisma.$transaction(async (tx) => {
      // Atomic concurrency lock check: Đảm bảo không có request nào vừa tạo bản ghi mở song song
      const concurrentOpen = await tx.attendanceRecord.findFirst({
        where: { userId: actor.userId, status: AttendanceStatus.CHECKED_IN, checkOutAt: null },
        orderBy: { checkInAt: 'desc' },
      });
      if (concurrentOpen) {
        const isSameWorkDate = concurrentOpen.workDate.toISOString().slice(0, 10) === workDate.toISOString().slice(0, 10);
        if (isSameWorkDate) {
          if (isAccountingDepartment) {
            return tx.attendanceRecord.findUnique({
              where: { id: concurrentOpen.id },
              include: this.attendanceInclude(),
            });
          }
          throw conflict('ALREADY_CHECKED_IN', 'Bạn đang có một ca/lượt làm việc chưa check-out. Vui lòng check-out ca trước rồi mới được check-in ca mới!');
        } else {
          // Ca mở của ngày hôm trước bị quên check-out -> Tự động đóng ca cũ thành MISSING (Thiếu check-out) để nhân viên vào ca hôm nay bình thường
          await tx.attendanceRecord.updateMany({
            where: {
              userId: actor.userId,
              checkOutAt: null,
              workDate: { lt: workDate },
            },
            data: {
              status: AttendanceStatus.MISSING,
              notes: 'Tự động đóng ca ngày trước do nhân viên quên check-out khi vào ca mới hôm nay',
            },
          });
        }
      }

      if (photo) {
        const attached = await tx.uploadedFile.updateMany({
          where: {
            id: photo.id,
            status: UploadedFileStatus.TEMPORARY,
            uploadedById: actor.userId,
            deletedAt: null,
          },
          data: { status: UploadedFileStatus.ATTACHED },
        });
        if (attached.count !== 1) {
          throw badRequest('ATTENDANCE_PHOTO_INVALID', 'Ảnh chấm công không còn khả dụng');
        }
      }

      const record = await tx.attendanceRecord.create({
        data: {
          userId: actor.userId,
          departmentId: targetDepartmentId,
          shiftAssignmentId: assignment?.id,
          photoFileId: finalPhotoId,
          workDate,
          checkInAt: now,
          checkInLatitude: dto.latitude,
          checkInLongitude: dto.longitude,
          checkInIp: ip,
          isUnplannedOt,
          lateMinutes,
          latePenaltyLevel,
          latePenaltyAmount,
          latePenaltyWorkDays,
          notes: lateMinutes > 0 ? `Đi muộn ${lateMinutes} phút` : undefined,
          verifications: {
            create: [
              {
                type: AttendanceVerificationType.GPS,
                success: true,
                metadata: {
                  attendanceLocationId: location.id,
                  accuracy: dto.accuracy,
                },
              },
              {
                type: AttendanceVerificationType.FACE,
                success: face.matched,
                score: face.confidence,
                provider: face.provider,
                metadata: {
                  reason: face.reason,
                  photoFileId: photo?.id,
                  legacyFaceImage: photo ? undefined : Boolean(dto.faceImage),
                },
              },
            ],
          },
        },
        include: this.attendanceInclude(),
      });
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'attendance.checkin',
          entityType: 'AttendanceRecord',
          entityId: record.id,
          metadata: { workDate: dto.workDate, departmentId: targetDepartmentId, photoFileId: finalPhotoId, isUnplannedOt },
        },
      });
      return record;
    }, { timeout: 20000 });
  }

  async checkOut(dto: CheckOutDto, actor: AuthenticatedUser, ip: string) {
    const today = this.businessTime.startOfBusinessDate(this.businessTime.businessDateString());

    // 1. Tìm bản ghi check-in ĐANG MỞ (chưa checkout)
    const record = await this.prisma.attendanceRecord.findFirst({
      where: {
        userId: actor.userId,
        status: { in: [AttendanceStatus.CHECKED_IN, AttendanceStatus.ADJUSTED] },
        checkOutAt: null,
      },
      include: { shiftAssignment: { include: { shift: true } }, department: true },
      orderBy: { checkInAt: 'desc' },
    });

    if (!record) {
      // Nếu không có bản ghi nào đang mở, kiểm tra xem có bản ghi đã checkout gần đây để báo lỗi chính xác
      const latestRecord = await this.prisma.attendanceRecord.findFirst({
        where: { userId: actor.userId },
        orderBy: { checkInAt: 'desc' },
      });
      if (latestRecord && (latestRecord.checkOutAt || latestRecord.status === AttendanceStatus.CHECKED_OUT)) {
        throw conflict('ALREADY_CHECKED_OUT', 'Bảng công đã checkout. Không có ca làm việc nào đang mở.');
      }
      if (latestRecord && latestRecord.status === AttendanceStatus.MISSING) {
        throw conflict('ALREADY_CHECKED_OUT', 'Ca làm việc trước đó đã bị đóng do quá hạn check-out (MISSING). Bạn không có ca nào đang mở để check-out.');
      }
      throw badRequest('NOT_CHECKED_IN', 'Chưa có bản ghi check-in đang mở');
    }

    const isLiveDepartment = Boolean(
      (record.department?.name && record.department.name.toLowerCase().includes('live')) ||
      (record.department?.code && record.department.code.toLowerCase().includes('live'))
    );

    const now = new Date();

    // Kiểm tra ca làm việc quá hạn:
    // Với phòng ban thường: qua 0:00 ngày hôm sau là hết hạn.
    // Với phòng Live: ca đêm có thể kéo dài qua ngày hôm sau, nhưng không được quá 16 tiếng kể từ lúc check-in.
    const isShiftExpired = !isLiveDepartment 
      ? record.workDate.getTime() < today.getTime()
      : (now.getTime() - record.checkInAt.getTime() > 16 * 60 * 60 * 1000);

    if (isShiftExpired) {
      await this.prisma.attendanceRecord.update({
        where: { id: record.id },
        data: {
          status: AttendanceStatus.MISSING,
          checkOutAt: null,
          notes: 'Tự động đóng ca do quá hạn check-out, tính quên check-out (0 công)',
        },
      });
      throw badRequest('SHIFT_ALREADY_EXPIRED', 'Ca làm việc đã hết hạn check-out và được tính là quên check-out (0 công). Bạn có thể làm đơn giải trình bổ sung check-out nếu cần!');
    }

    const workedMinutes = this.minutesBetween(record.checkInAt, now);
    const earlyCheckoutReason = dto.earlyCheckoutReason?.trim();
    const LIVE_MIN_SHIFT_MINUTES = 4 * 60 + 50; // 290 phút (4 giờ 50 phút)
    const recordWorkDateStr = record.workDate.toISOString().slice(0, 10);
    const currentVnDateStr = this.businessTime.businessDateString(now);
    const isLiveMinExempt = isLiveMinExemptDate(recordWorkDateStr) || isLiveMinExemptDate(currentVnDateStr);
    if (!isLiveMinExempt && isLiveDepartment && workedMinutes < LIVE_MIN_SHIFT_MINUTES && !earlyCheckoutReason) {
      throw badRequest(
        'EARLY_CHECKOUT_REASON_REQUIRED',
        'Nhân sự phòng Live làm chưa đủ 4 giờ 50 phút. Vui lòng nhập lý do ra ca sớm trước khi check-out.'
      );
    }

    const liveProofFileIds = Array.from(new Set((dto.liveProofFileIds || []).filter(Boolean)));

    let photo = dto.photoFileId ? await this.validateAttendancePhoto(dto.photoFileId, actor.userId) : null;
    let faceImage = photo?.fileUrl ?? dto.faceImage;
    const rawBase64 = dto.photoBase64 || (dto as any).photoBase64;
    if (!faceImage && !rawBase64) throw badRequest('ATTENDANCE_PHOTO_REQUIRED', 'Cần ảnh chấm công để ra ca');

    const location = await this.findAllowedLocation(record.departmentId, dto.latitude, dto.longitude);
    // Bỏ qua kiểm tra Wi-Fi / IP, giữ nguyên kiểm tra vị trí địa lý (GPS) và nhận diện khuôn mặt
    // await this.assertIpAllowed(actor, location, ip, dto.wifiSsid);
    // await this.assertWifiAllowed(record.departmentId, dto.wifiSsid, dto.wifiBssid);

    let photoBuffer: Buffer | undefined;
    if (dto.photoFileId && recentAttendanceBufferCache.has(dto.photoFileId)) {
      photoBuffer = recentAttendanceBufferCache.get(dto.photoFileId)!.buffer;
    } else if (rawBase64 && !photo) {
      const cleanBase64 = rawBase64.includes('base64,') ? rawBase64.split('base64,')[1] : rawBase64;
      photoBuffer = Buffer.from(cleanBase64, 'base64');
    }

    const face = await this.faceVerification.verifyAttendanceFace({
      userId: actor.userId,
      image: faceImage,
      storageKey: photo?.storageKey,
      imageBuffer: photoBuffer,
    });
    if (!face.matched) {
      throw badRequest('FACE_VERIFICATION_FAILED', face.reason ?? 'Xác minh khuôn mặt không thành công');
    }

    let finalPhotoId = photo?.id;
    if (photoBuffer && !photo) {
      const uploadedFile = await this.uploads.uploadFromBuffer(
        photoBuffer,
        'attendance-checkout.jpg',
        'image/jpeg',
        UploadPurpose.ATTENDANCE,
        actor.userId
      );
      finalPhotoId = uploadedFile.fileId;
      photo = await this.prisma.uploadedFile.findUnique({ where: { id: finalPhotoId } });
    }

    if (photo) {
      this.applyWatermarkInBackground(photo, actor.userId, dto.latitude, dto.longitude);
    }

    return this.prisma.$transaction(async (tx) => {
      if (photo) {
        const attached = await tx.uploadedFile.updateMany({
          where: {
            id: photo.id,
            status: UploadedFileStatus.TEMPORARY,
            uploadedById: actor.userId,
            deletedAt: null,
          },
          data: { status: UploadedFileStatus.ATTACHED },
        });
        if (attached.count !== 1) {
          throw badRequest('ATTENDANCE_PHOTO_INVALID', 'Ảnh chấm công không còn khả dụng');
        }
      }

      const earlyNote =
        isLiveDepartment && workedMinutes < LIVE_MIN_SHIFT_MINUTES && earlyCheckoutReason
          ? `Ra ca sớm (${workedMinutes} phút): ${earlyCheckoutReason}`
          : undefined;
      const mergedNotes = earlyNote
        ? record.notes
          ? `${record.notes} | ${earlyNote}`
          : earlyNote
        : undefined;

      const updated = await tx.attendanceRecord.updateMany({
        where: { id: record.id, checkOutAt: null },
        data: {
          checkOutAt: now,
          checkOutLatitude: dto.latitude,
          checkOutLongitude: dto.longitude,
          checkOutPhotoFileId: finalPhotoId ?? photo?.id,
          checkOutIp: ip,
          status: AttendanceStatus.CHECKED_OUT,
          ...(mergedNotes ? { notes: mergedNotes } : {}),
        },
      });
      if (updated.count === 0) throw conflict('ALREADY_CHECKED_OUT', 'Bảng công đã checkout');

      if (liveProofFileIds.length > 0) {
        const validProofFiles = await tx.uploadedFile.findMany({
          where: {
            id: { in: liveProofFileIds },
            uploadedById: actor.userId,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (validProofFiles.length !== liveProofFileIds.length) {
          throw badRequest('ATTENDANCE_PHOTO_INVALID', 'Một hoặc nhiều ảnh minh chứng ca Live không hợp lệ.');
        }

        await tx.uploadedFile.updateMany({
          where: {
            id: { in: liveProofFileIds },
            status: UploadedFileStatus.TEMPORARY,
            uploadedById: actor.userId,
            deletedAt: null,
          },
          data: { status: UploadedFileStatus.ATTACHED },
        });

        await tx.attendanceProofPhoto.createMany({
          data: liveProofFileIds.map((fileId) => ({
            attendanceRecordId: record.id,
            fileId,
          })),
        });
      }

      // Tự động dọn dẹp các ca cũ của ngày trước bị quên check-out -> gán MISSING và GIỮ NGUYÊN checkOutAt: null
      await tx.attendanceRecord.updateMany({
        where: {
          userId: actor.userId,
          checkOutAt: null,
          workDate: { lt: record.workDate },
        },
        data: {
          status: AttendanceStatus.MISSING,
          notes: 'Quên check-out (0 công)',
        },
      });

      // Nếu có bản ghi trùng CÙNG NGÀY record.workDate do race condition:
      await tx.attendanceRecord.updateMany({
        where: {
          userId: actor.userId,
          checkOutAt: null,
          workDate: record.workDate,
          id: { not: record.id },
        },
        data: {
          checkOutAt: now,
          checkOutLatitude: dto.latitude,
          checkOutLongitude: dto.longitude,
          checkOutPhotoFileId: finalPhotoId ?? photo?.id,
          checkOutIp: ip,
          status: AttendanceStatus.CHECKED_OUT,
        },
      });

      await tx.attendanceVerification.createMany({
        data: [
          {
            attendanceRecordId: record.id,
            type: AttendanceVerificationType.GPS,
            success: true,
            metadata: {
              attendanceLocationId: location.id,
              accuracy: dto.accuracy,
            },
          },
          {
            attendanceRecordId: record.id,
            type: AttendanceVerificationType.FACE,
            success: face.matched,
            score: face.confidence,
            provider: face.provider,
            metadata: {
              reason: face.reason,
              photoFileId: photo?.id,
              legacyFaceImage: photo ? undefined : Boolean(dto.faceImage),
            },
          },
        ],
      });

      // Tính OT hợp lệ: đối chiếu thời gian checkout thực tế với OvertimeRequest APPROVED
      const shift = record.shiftAssignment?.shift;
      let approvedOvertimeMinutes = 0;
      if (shift && now > record.checkInAt) {
        const workDate = record.workDate;
        const [eh, em] = shift.endTime.split(':').map(Number);
        const scheduledEnd = new Date(workDate);
        scheduledEnd.setHours(eh, em, 0, 0);
        const [sh2, sm2] = shift.startTime.split(':').map(Number);
        const shiftStartForOt = new Date(workDate);
        shiftStartForOt.setHours(sh2, sm2, 0, 0);
        if (scheduledEnd <= shiftStartForOt) {
          scheduledEnd.setDate(scheduledEnd.getDate() + 1);
        }

        // Lấy tất cả OT request APPROVED của user trong ngày làm việc này
        const approvedOTs = await this.prisma.overtimeRequest.findMany({
          where: {
            userId: actor.userId,
            status: 'APPROVED',
            workDate: record.workDate,
          },
        });

        // OT TRƯỚC CA: giao điểm [checkInAt ─── shiftStart] ∩ [đơn OT]
        if (record.checkInAt < shiftStartForOt) {
          for (const ot of approvedOTs) {
            const otStart = ot.startAt > record.checkInAt ? ot.startAt : record.checkInAt;
            const otEnd   = ot.endAt < shiftStartForOt ? ot.endAt : shiftStartForOt;
            if (otEnd > otStart) {
              approvedOvertimeMinutes += Math.floor((otEnd.getTime() - otStart.getTime()) / 60_000);
            }
          }
        }

        // OT SAU CA: giao điểm [shiftEnd ─── checkOut] ∩ [đơn OT]
        if (now > scheduledEnd) {
          for (const ot of approvedOTs) {
            const otStart = ot.startAt > scheduledEnd ? ot.startAt : scheduledEnd;
            const otEnd   = ot.endAt < now ? ot.endAt : now;
            if (otEnd > otStart) {
              approvedOvertimeMinutes += Math.floor((otEnd.getTime() - otStart.getTime()) / 60_000);
            }
          }
        }
      }

      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'attendance.checkout',
          entityType: 'AttendanceRecord',
          entityId: record.id,
          metadata: {
            checkInAt: record.checkInAt,
            checkOutAt: now,
            workedMinutes: this.minutesBetween(record.checkInAt, now),
            approvedOvertimeMinutes,
          },
        },
      });
      return tx.attendanceRecord.findUnique({
        where: { id: record.id },
        include: this.attendanceInclude(),
      });
    }, { timeout: 20000 });
  }

  async current(actor: AuthenticatedUser) {
    const todayVnStr = this.businessTime.businessDateString();
    const today = this.businessTime.startOfBusinessDate(todayVnStr);
    const yesterday = this.businessTime.addDays(today, -1);

    // Kiểm tra xem nhân sự có thuộc phòng Live không
    const memberships = await this.prisma.departmentMember.findMany({
      where: { userId: actor.userId, leftAt: null },
      include: { department: true },
    });
    const isLive = memberships.some((m) =>
      Boolean(
        (m.department?.name && m.department.name.toLowerCase().includes('live')) ||
        (m.department?.code && m.department.code.toLowerCase().includes('live')),
      ),
    );

    let record: any = null;
    if (isLive) {
      // Đối với phòng Live: Ưu tiên tìm lượt chưa checkout (kể cả từ hôm trước hoặc ca đêm)
      const openRecord = await this.prisma.attendanceRecord.findFirst({
        where: { userId: actor.userId, status: AttendanceStatus.CHECKED_IN, checkOutAt: null },
        include: this.attendanceInclude(),
        orderBy: { checkInAt: 'desc' },
      });
      if (openRecord) {
        const recDateStr = openRecord.workDate.toISOString().slice(0, 10);
        return {
          state: this.stateFor(openRecord),
          attendance: this.toAttendanceSummary(openRecord),
          isLiveDepartment: isLive,
          isLiveMinExempt: isLiveMinExemptDate(recDateStr) || isLiveMinExemptDate(todayVnStr),
        };
      }
    }

    record = await this.prisma.attendanceRecord.findFirst({
      where: {
        userId: actor.userId,
        workDate: { gte: yesterday, lte: today },
      },
      include: this.attendanceInclude(),
      orderBy: [{ workDate: 'desc' }, { checkInAt: 'desc' }],
    });
    if (!record) return { state: 'NONE', attendance: null };

    // Bỏ qua ca làm việc của ngày hôm trước nếu đã checkout xong hoặc đã quá giờ cho phép checkout
    const isPreviousDay = record.workDate.getTime() < today.getTime();
    if (isPreviousDay) {
      if (record.checkOutAt || record.status === AttendanceStatus.CHECKED_OUT || record.status === AttendanceStatus.MISSING) {
        return { state: 'NONE', attendance: null };
      }

      const shift = record.shiftAssignment?.shift;
      if (shift) {
        const shiftEnd = this.shiftEndDateTime(record.workDate, shift.startTime, shift.endTime);
        const maxCheckoutTime = new Date(shiftEnd.getTime() + (shift.checkOutLateMinutes * 60000));

        if (new Date() > maxCheckoutTime) {
          return { state: 'NONE', attendance: null };
        }
      }
    }

    return {
      state: this.stateFor(record),
      attendance: this.toAttendanceSummary(record),
      isLiveDepartment: isLive,
    };
  }



  async myHistory(actor: AuthenticatedUser, query: AttendanceQueryDto) {
    const where: Prisma.AttendanceRecordWhereInput = {
      userId: actor.userId,
      ...(query.status ? { status: query.status } : {}),
      ...(this.businessTime.inclusiveDateRange(query.fromDate, query.toDate)
        ? { workDate: this.businessTime.inclusiveDateRange(query.fromDate, query.toDate) }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where,
        include: this.attendanceInclude(),
        orderBy: [{ workDate: 'desc' }, { checkInAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.attendanceRecord.count({ where }),
    ]);
    return this.paginate(items.map((item) => this.toAttendanceSummary(item)), total, query.page, query.limit);
  }

  async detail(id: string, actor: AuthenticatedUser) {
    const record = await this.prisma.attendanceRecord.findUnique({
      where: { id },
      include: this.attendanceInclude(),
    });
    if (!record) throw notFound('ATTENDANCE_NOT_FOUND', 'Không tìm thấy bảng công');
    await this.assertAttendanceAccess(actor, record.userId, record.departmentId);

    // Bổ sung kiểm tra đơn công tác đã duyệt
    const workDateStr = record.workDate.toISOString().slice(0, 10);
    const trip = await this.prisma.employeeRequest.findFirst({
      where: {
        userId: record.userId,
        type: EmployeeRequestType.BUSINESS_TRIP,
        status: EmployeeRequestStatus.APPROVED,
      },
      orderBy: { createdAt: 'desc' },
    });

    let effectiveRecord = record;
    if (trip) {
      const meta: any = trip.attachmentMetadata || {};
      const fromStr = meta.fromDate
        ? (typeof meta.fromDate === 'string' ? meta.fromDate.slice(0, 10) : new Date(meta.fromDate).toISOString().slice(0, 10))
        : null;
      const toStr = meta.toDate
        ? (typeof meta.toDate === 'string' ? meta.toDate.slice(0, 10) : new Date(meta.toDate).toISOString().slice(0, 10))
        : fromStr;

      if (fromStr && workDateStr >= fromStr && workDateStr <= (toStr || fromStr)) {
        const tripMeta: any = trip.attachmentMetadata || {};
        const parseTripTime = (timeVal: any, fallbackH: number, fallbackM: number) => {
          if (!timeVal) return { h: fallbackH, m: fallbackM };
          if (typeof timeVal === 'string') {
            if (timeVal.includes('T') || timeVal.includes('Z')) {
              const d = new Date(timeVal);
              if (!isNaN(d.getTime())) {
                const vnHours = (d.getUTCHours() + 7) % 24;
                return { h: vnHours, m: d.getUTCMinutes() };
              }
            }
            if (timeVal.includes(':')) {
              const parts = timeVal.split(':');
              const h = parseInt(parts[0], 10);
              const m = parseInt(parts[1], 10);
              return { h: isNaN(h) ? fallbackH : h, m: isNaN(m) ? fallbackM : m };
            }
          }
          return { h: fallbackH, m: fallbackM };
        };

        const startParsed = parseTripTime(tripMeta.startTime, 9, 0);
        const endParsed = parseTripTime(tripMeta.endTime, 17, 30);

        const checkInAt = new Date(record.workDate);
        checkInAt.setUTCHours(startParsed.h - 7, startParsed.m, 0, 0);

        const checkOutAt = new Date(record.workDate);
        if (endParsed.h === 0 && endParsed.m === 0) {
          checkOutAt.setUTCDate(checkOutAt.getUTCDate() + 1);
          checkOutAt.setUTCHours(0 - 7, 0, 0, 0);
        } else {
          checkOutAt.setUTCHours(endParsed.h - 7, endParsed.m, 0, 0);
        }

        const location = tripMeta.location || '';
        const purpose = tripMeta.purpose || trip.content || '';
        const noteText = `Công tác: ${location || 'Bên ngoài'}${purpose ? ` (${purpose})` : ''}`;

        effectiveRecord = {
          ...record,
          checkInAt,
          checkOutAt,
          status: AttendanceStatus.ADJUSTED,
          lateMinutes: 0,
          notes: record.notes ? (record.notes.includes('Công tác') ? record.notes : `${record.notes} | ${noteText}`) : noteText,
        };
      }
    }

    const location = await this.locationFromRecord(effectiveRecord);
    return this.toAttendanceDetail(effectiveRecord, location);
  }

  async activeLocations(actor: AuthenticatedUser) {
    const visibleDepartmentIds = await this.relevantDepartmentIds(actor);
    const locations = await this.prisma.attendanceLocation.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        ...(visibleDepartmentIds === null
          ? {}
          : {
            OR: [
              { departments: { none: {} }, branchId: null },
              { departments: { some: { id: { in: visibleDepartmentIds } } } },
              { departments: { none: {} }, branch: { departments: { some: { id: { in: visibleDepartmentIds } } } } },
            ],
          }),
      },
      select: {
        id: true,
        name: true,
        latitude: true,
        longitude: true,
        radiusMeters: true,
        branchId: true,
        departments: { select: { id: true } },
      },
      orderBy: { name: 'asc' },
    });
    return locations.map((location) => ({
      ...location,
      latitude: Number(location.latitude),
      longitude: Number(location.longitude),
      departmentIds: location.departments.map(d => d.id),
    }));
  }

  async createAdjustment(dto: CreateAttendanceAdjustmentDto, actor: AuthenticatedUser) {
    const departmentId = await this.scope.getPrimaryDepartmentId(actor.userId);
    if (dto.attendanceRecordId) {
      const record = await this.prisma.attendanceRecord.findUnique({
        where: { id: dto.attendanceRecordId },
      });
      if (!record) throw notFound('ATTENDANCE_NOT_FOUND', 'Không tìm thấy bảng công');
      if (record.userId !== actor.userId) {
        throw badRequest('ATTENDANCE_ADJUSTMENT_OWNER_ONLY', 'Chỉ được tạo yêu cầu sửa công của chính mình');
      }
    }
    const created = await this.prisma.attendanceAdjustment.create({
      data: {
        userId: actor.userId,
        departmentId,
        attendanceRecordId: dto.attendanceRecordId,
        requestedCheckInAt: dto.requestedCheckInAt ? new Date(dto.requestedCheckInAt) : undefined,
        requestedCheckOutAt: dto.requestedCheckOutAt ? new Date(dto.requestedCheckOutAt) : undefined,
        reason: dto.reason,
      },
      include: {
        user: { select: { profile: { select: { fullName: true } } } },
        department: { select: { leaderUserId: true } },
      },
    });

    const leaderId = created.department?.leaderUserId;
    if (leaderId && leaderId !== actor.userId) {
      const actorName = created.user?.profile?.fullName || 'Nhân viên';
      this.notifications.createForUsers(this.prisma, [leaderId], {
        type: 'ATTENDANCE_ADJUSTMENT' as any,
        title: 'Yêu cầu sửa công mới',
        body: `${actorName} vừa gửi yêu cầu sửa công`,
        metadata: { adjustmentId: created.id },
      }).then((notif) => {
        this.notifications.emitCreated(notif);
      }).catch(() => null);
    }

    return created;
  }

  async approveAdjustment(id: string, actor: AuthenticatedUser) {
    const approved = await this.prisma.$transaction(async (tx) => {
      const adjustment = await tx.attendanceAdjustment.findUnique({
        where: { id },
        include: { attendanceRecord: true },
      });
      if (!adjustment) throw notFound('ATTENDANCE_ADJUSTMENT_NOT_FOUND', 'Không tìm thấy yêu cầu sửa công');
      await this.scope.assertDepartmentAccessAsync(actor, adjustment.departmentId);
      if (adjustment.status !== AttendanceAdjustmentStatus.PENDING) {
        throw badRequest('ATTENDANCE_ADJUSTMENT_ALREADY_PROCESSED', 'Yêu cầu sửa công đã được xử lý');
      }
      const oldValue = adjustment.attendanceRecord
        ? {
            checkInAt: adjustment.attendanceRecord.checkInAt,
            checkOutAt: adjustment.attendanceRecord.checkOutAt,
          }
        : null;
      if (adjustment.attendanceRecordId && adjustment.attendanceRecord) {
        const existingRec = adjustment.attendanceRecord;
        const reqIn = adjustment.requestedCheckInAt;
        const reqOut = adjustment.requestedCheckOutAt;
        const shouldMoveTapToCheckOut = Boolean(
          reqIn &&
          !reqOut &&
          !existingRec.checkOutAt &&
          existingRec.checkInAt &&
          existingRec.checkInAt.getTime() - reqIn.getTime() >= 2 * 60 * 60 * 1000
        );
        const willHaveCheckOut = Boolean(reqOut || existingRec.checkOutAt || shouldMoveTapToCheckOut);
        await tx.attendanceRecord.update({
          where: { id: adjustment.attendanceRecordId },
          data: {
            checkInAt: reqIn ?? undefined,
            checkOutAt: reqOut ?? (shouldMoveTapToCheckOut ? existingRec.checkInAt : undefined),
            ...(reqIn ? {
              lateMinutes: 0,
              latePenaltyLevel: null,
              latePenaltyAmount: null,
              latePenaltyWorkDays: null,
              isUnplannedOt: false,
            } : {}),
            ...(shouldMoveTapToCheckOut ? {
              checkOutPhotoFileId: existingRec.checkOutPhotoFileId ?? existingRec.photoFileId,
              checkOutLatitude: existingRec.checkOutLatitude ?? existingRec.checkInLatitude,
              checkOutLongitude: existingRec.checkOutLongitude ?? existingRec.checkInLongitude,
              checkOutIp: existingRec.checkOutIp ?? existingRec.checkInIp,
            } : {}),
            ...(willHaveCheckOut ? { status: AttendanceStatus.ADJUSTED, notes: null } : {}),
          },
        });
      }
      const result = await tx.attendanceAdjustment.update({
        where: { id },
        data: {
          status: AttendanceAdjustmentStatus.APPROVED,
          decidedByUserId: actor.userId,
          decidedAt: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'attendance.adjustment.approve',
          entityType: 'AttendanceAdjustment',
          entityId: id,
          metadata: {
            attendanceRecordId: adjustment.attendanceRecordId,
            oldValue,
            newValue: {
              checkInAt: adjustment.requestedCheckInAt,
              checkOutAt: adjustment.requestedCheckOutAt,
            },
          },
        },
      });
      return { result, adjustmentUserId: adjustment.userId };
    });

    if (approved.adjustmentUserId) {
      this.notifications.createForUsers(this.prisma, [approved.adjustmentUserId], {
        type: 'ATTENDANCE_ADJUSTMENT' as any,
        title: 'Yêu cầu sửa công đã được duyệt',
        body: 'Yêu cầu sửa công của bạn đã được phê duyệt thành công.',
        metadata: { adjustmentId: id },
      }).then((notif) => {
        this.notifications.emitCreated(notif);
      }).catch(() => null);
    }

    return approved.result;
  }

  async findAll(actor: AuthenticatedUser, query: AttendanceQueryDto) {
    const visibleDepartmentIds = await this.scope.getVisibleDepartmentIds(actor);
    const departmentFilter = this.departmentFilter(query.departmentId, visibleDepartmentIds);
    const where: Prisma.AttendanceRecordWhereInput = {
      user: { deletedAt: null, isActive: true },
      ...(departmentFilter ? { departmentId: departmentFilter } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(this.businessTime.inclusiveDateRange(query.fromDate, query.toDate)
        ? { workDate: this.businessTime.inclusiveDateRange(query.fromDate, query.toDate) }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where,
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
          shiftAssignment: { include: { shift: true } },
            photoFile: { select: { id: true, fileUrl: true } },
        },
        orderBy: [{ workDate: 'desc' }, { checkInAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.attendanceRecord.count({ where }),
    ]);

    // Bổ sung đồng bộ thông tin đơn công tác đã duyệt (BUSINESS_TRIP)
    const userIds = Array.from(new Set(items.map((i) => i.userId)));
    let businessTrips: any[] = [];
    if (userIds.length > 0) {
      businessTrips = await this.prisma.employeeRequest.findMany({
        where: {
          type: EmployeeRequestType.BUSINESS_TRIP,
          status: EmployeeRequestStatus.APPROVED,
          userId: { in: userIds },
        },
      });
    }

    const processedItems = items.map((item) => {
      const workDateStr = item.workDate.toISOString().slice(0, 10);
      const trip = businessTrips.find((b) => {
        if (b.userId !== item.userId) return false;
        const meta: any = b.attachmentMetadata || {};
        const fromStr = meta.fromDate
          ? (typeof meta.fromDate === 'string' ? meta.fromDate.slice(0, 10) : new Date(meta.fromDate).toISOString().slice(0, 10))
          : null;
        const toStr = meta.toDate
          ? (typeof meta.toDate === 'string' ? meta.toDate.slice(0, 10) : new Date(meta.toDate).toISOString().slice(0, 10))
          : fromStr;
        if (!fromStr) return false;
        return workDateStr >= fromStr && workDateStr <= (toStr || fromStr);
      });

      if (trip) {
        const tripMeta: any = trip.attachmentMetadata || {};
        const parseTripTime = (timeVal: any, fallbackH: number, fallbackM: number) => {
          if (!timeVal) return { h: fallbackH, m: fallbackM };
          if (typeof timeVal === 'string') {
            if (timeVal.includes('T') || timeVal.includes('Z')) {
              const d = new Date(timeVal);
              if (!isNaN(d.getTime())) {
                const vnHours = (d.getUTCHours() + 7) % 24;
                return { h: vnHours, m: d.getUTCMinutes() };
              }
            }
            if (timeVal.includes(':')) {
              const parts = timeVal.split(':');
              const h = parseInt(parts[0], 10);
              const m = parseInt(parts[1], 10);
              return { h: isNaN(h) ? fallbackH : h, m: isNaN(m) ? fallbackM : m };
            }
          }
          return { h: fallbackH, m: fallbackM };
        };

        const startParsed = parseTripTime(tripMeta.startTime, 9, 0);
        const endParsed = parseTripTime(tripMeta.endTime, 17, 30);

        const checkInAt = new Date(item.workDate);
        checkInAt.setUTCHours(startParsed.h - 7, startParsed.m, 0, 0);

        const checkOutAt = new Date(item.workDate);
        if (endParsed.h === 0 && endParsed.m === 0) {
          // 00:00 đêm -> Kết thúc ca vào 00:00 sáng hôm sau
          checkOutAt.setUTCDate(checkOutAt.getUTCDate() + 1);
          checkOutAt.setUTCHours(0 - 7, 0, 0, 0);
        } else {
          checkOutAt.setUTCHours(endParsed.h - 7, endParsed.m, 0, 0);
        }

        const location = tripMeta.location || '';
        const purpose = tripMeta.purpose || trip.content || '';
        const noteText = `Công tác: ${location || 'Bên ngoài'}${purpose ? ` (${purpose})` : ''}`;

        return {
          ...item,
          checkInAt,
          checkOutAt,
          status: AttendanceStatus.ADJUSTED,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          notes: item.notes ? (item.notes.includes('Công tác') ? item.notes : `${item.notes} | ${noteText}`) : noteText,
        };
      }

      return item;
    });

    return this.paginate(processedItems, total, query.page, query.limit);
  }

  async getDashboardStats(actor: AuthenticatedUser, query: AttendanceQueryDto) {
    const visibleDepartmentIds = await this.scope.getVisibleDepartmentIds(actor);
    const departmentFilter = this.departmentFilter(query.departmentId, visibleDepartmentIds);
    const dateRange = this.businessTime.inclusiveDateRange(query.fromDate, query.toDate);
    const workDateFilter = dateRange || { equals: this.businessTime.startOfBusinessDate(this.businessTime.businessDateString()) };

    const records = await this.prisma.attendanceRecord.findMany({
      where: {
        user: { deletedAt: null, isActive: true },
        ...(departmentFilter ? { departmentId: departmentFilter } : {}),
        workDate: workDateFilter,
      },
      include: { shiftAssignment: { include: { shift: true } } },
    });

    const totalUsersCount = await this.prisma.user.count({
      where: {
        deletedAt: null,
        isActive: true,
        accountStatus: 'ACTIVE',
        ...(departmentFilter ? { departmentLinks: { some: { departmentId: departmentFilter as any, leftAt: null } } } : {}),
      },
    });

    const totalPresent = records.length;
    let onTime = 0;
    let late = 0;

    for (const r of records) {
      if (!r.checkInAt || !r.shiftAssignment?.shift) continue;
      const shiftStart = this.shiftDateTime(r.workDate, r.shiftAssignment.shift.startTime);
      const limitTime = new Date(shiftStart.getTime() + r.shiftAssignment.shift.checkInLateMinutes * 60_000);
      if (r.checkInAt <= limitTime) {
        onTime++;
      } else {
        late++;
      }
    }

    const absent = Math.max(0, totalUsersCount - totalPresent);

    return {
      totalUsers: totalUsersCount,
      present: totalPresent,
      onTime,
      late,
      absent,
    };
  }

  createLocation(dto: CreateAttendanceLocationDto) {
    const { departmentIds, ...rest } = dto;
    return this.prisma.attendanceLocation.create({
      data: {
        ...rest,
        departments: departmentIds?.length ? { connect: departmentIds.map((id) => ({ id })) } : undefined,
      },
    });
  }

  updateLocation(id: string, dto: UpdateAttendanceLocationDto) {
    const { departmentIds, ...rest } = dto;
    return this.prisma.attendanceLocation.update({
      where: { id },
      data: {
        ...rest,
        departments: departmentIds !== undefined ? { set: departmentIds.map((deptId) => ({ id: deptId })) } : undefined,
      },
    });
  }

  async removeLocation(id: string) {
    // Soft delete location
    const location = await this.prisma.attendanceLocation.findUnique({ where: { id } });
    if (!location) throw notFound('LOCATION_NOT_FOUND', 'Không tìm thấy điểm chấm công');
    return this.prisma.attendanceLocation.update({
      where: { id },
      data: {
        isActive: false,
        deletedAt: new Date(),
      },
    });
  }

  createWifi(dto: CreateWifiConfigDto) {
    return this.prisma.wifiConfig.create({ data: dto });
  }

  trackLocation(dto: TrackLocationDto, userId: string) {
    return this.prisma.locationTracking.create({
      data: {
        userId,
        latitude: dto.latitude,
        longitude: dto.longitude,
        accuracyMeters: dto.accuracyMeters,
      },
    });
  }

  private attendanceInclude() {
    return {
      verifications: true,
      department: {
        select: { id: true, name: true, code: true },
      },
      photoFile: {
        select: { id: true, fileUrl: true, mimeType: true, size: true },
      },
      checkOutPhotoFile: {
        select: { id: true, fileUrl: true, mimeType: true, size: true },
      },
      liveProofPhotos: {
        include: {
          file: {
            select: { id: true, fileUrl: true, mimeType: true, size: true },
          },
        },
        orderBy: { createdAt: 'asc' as const },
      },
      adjustments: {
        select: {
          id: true,
          status: true,
          requestedCheckInAt: true,
          requestedCheckOutAt: true,
          reason: true,
          decidedAt: true,
        },
        orderBy: { createdAt: 'desc' as const },
      },
      shiftAssignment: { include: { shift: true, department: true } },
      user: {
        select: {
          id: true,
          userCode: true,
          phone: true,
          email: true,
          profile: true,
        },
      },
    };
  }

  private async validateAttendancePhoto(photoFileId: string, userId: string) {
    const file = await this.prisma.uploadedFile.findUnique({ where: { id: photoFileId } });
    if (!file || file.deletedAt) throw notFound('ATTENDANCE_PHOTO_INVALID', 'Ảnh chấm công không hợp lệ');
    if (file.uploadedById !== userId) {
      throw forbidden('ATTENDANCE_PHOTO_FORBIDDEN', 'Không được dùng file của user khác');
    }
    if (file.purpose !== UploadPurpose.ATTENDANCE) {
      throw badRequest('ATTENDANCE_PHOTO_INVALID', 'File không đúng mục đích ATTENDANCE');
    }
    if (file.status !== UploadedFileStatus.TEMPORARY) {
      throw badRequest('ATTENDANCE_PHOTO_INVALID', 'File chấm công không còn ở trạng thái tạm');
    }
    return file;
  }

  private async findAllowedLocation(departmentId: string, latitude: number, longitude: number) {
    const department = await this.prisma.department.findUnique({
      where: { id: departmentId },
      include: { branch: true },
    });
    if (!department || !department.branch) {
      throw badRequest('NO_BRANCH_ASSIGNED', 'Phòng ban chưa được liên kết với chi nhánh nào.');
    }
    const branch = department.branch;

    if (!branch.isActive || branch.deletedAt) throw badRequest('OUTSIDE_ATTENDANCE_RADIUS', 'Chi nhánh hiện không hoạt động.');
    if (!branch.latitude || !branch.longitude) throw badRequest('OUTSIDE_ATTENDANCE_RADIUS', 'Chi nhánh chưa thiết lập vị trí tọa độ.');

    const distance = this.distanceMeters(
      latitude,
      longitude,
      Number(branch.latitude),
      Number(branch.longitude),
    );

    const allowedRadius = branch.allowedRadius ?? 100;
    if (distance > allowedRadius) {
      const diff = Math.round(distance - allowedRadius);
      throw badRequest('OUTSIDE_ATTENDANCE_RADIUS', `Ngoài phạm vi địa lý cho phép. Bạn đang cách chi nhánh ${diff} mét.`);
    }

    return branch;
  }

  private async assertIpAllowed(actor: AuthenticatedUser, location: any, rawIp: string, wifiSsid?: string): Promise<void> {
    // Đã loại bỏ ràng buộc mạng Wi-Fi / IP khi chấm công theo chính sách mới.
    // Hệ thống dựa vào GPS Location (bán kính văn phòng) và ảnh chụp khuôn mặt thực tế để bảo đảm bảo mật.
    return;
  }

  private async assertWifiAllowed(departmentId: string, ssid?: string, bssid?: string): Promise<void> {
    // Đã loại bỏ ràng buộc mạng Wi-Fi / BSSID khi chấm công theo chính sách mới.
    // Hệ thống dựa vào GPS Location (bán kính văn phòng) và ảnh chụp khuôn mặt thực tế để bảo đảm bảo mật.
    return;
  }

  private isWithinCheckInWindow(workDate: Date, startTime: string, earlyMinutes: number, lateMinutes: number): boolean {
    const shiftStart = this.shiftDateTime(workDate, startTime);
    const windowOpen = new Date(shiftStart.getTime() - earlyMinutes * 60_000);
    const windowClose = new Date(shiftStart.getTime() + lateMinutes * 60_000);
    const now = new Date();
    return now >= windowOpen && now <= windowClose;
  }

  private shiftDateTime(workDate: Date, time: string): Date {
    const [hour = 0, minute = 0] = time.split(':').map(Number);
    const date = new Date(workDate);
    date.setUTCHours(0, 0, 0, 0);
    const totalMinutes = hour * 60 + minute - 420;
    return new Date(date.getTime() + totalMinutes * 60_000);
  }

  private shiftEndDateTime(workDate: Date, startTime: string, endTime: string): Date {
    const start = this.shiftDateTime(workDate, startTime);
    const end = this.shiftDateTime(workDate, endTime);
    return end <= start ? this.businessTime.addDays(end, 1) : end;
  }

  private distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const toRad = (value: number) => (value * Math.PI) / 180;
    const earthRadius = 6_371_000;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  private applyWatermarkInBackground(
    photo: { storageKey: string; fileName: string },
    actorUserId: string,
    latitude?: number,
    longitude?: number,
  ) {
    setImmediate(async () => {
      try {
        const user = await this.prisma.user.findUnique({ where: { id: actorUserId } });
        const userProfile = await this.prisma.employeeProfile.findUnique({ where: { userId: actorUserId } });
        const imageBuffer = await this.storage.read(photo.storageKey);
        const watermarkedBuffer = await this.imageProcessing.addAttendanceWatermark(imageBuffer, {
          employeeName: userProfile?.fullName ?? 'Unknown',
          userCode: user?.userCode ?? actorUserId,
          latitude,
          longitude,
        });

        await this.storage.upload({
          buffer: watermarkedBuffer,
          fileName: photo.fileName,
          mimeType: 'image/jpeg',
          storageKey: photo.storageKey,
        });
      } catch (error) {
        console.warn('Background watermark processing failed:', error instanceof Error ? error.message : error);
      }
    });
  }

  private departmentFilter(
    requestedDepartmentId: string | undefined,
    visibleDepartmentIds: string[] | null,
  ): string | Prisma.StringFilter<'AttendanceRecord'> | undefined {
    if (visibleDepartmentIds === null) return requestedDepartmentId;
    if (requestedDepartmentId) {
      return visibleDepartmentIds.includes(requestedDepartmentId)
        ? requestedDepartmentId
        : { in: ['00000000-0000-0000-0000-000000000000'] };
    }
    return { in: visibleDepartmentIds.length ? visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'] };
  }

  private async relevantDepartmentIds(actor: AuthenticatedUser): Promise<string[] | null> {
    const visible = await this.scope.getVisibleDepartmentIds(actor);
    if (visible === null) return null;
    if (visible.length) return visible;
    if (this.scope.isRegionAdmin(actor)) return [];
    return [await this.scope.getPrimaryDepartmentId(actor.userId)];
  }

  private async assertAttendanceAccess(actor: AuthenticatedUser, userId: string, departmentId: string): Promise<void> {
    if (userId === actor.userId) return;
    if (actor.permissions.includes('attendance.read') && (await this.scope.canAccessDepartmentAsync(actor, departmentId))) return;
    throw forbidden('ATTENDANCE_FORBIDDEN', 'Không có quyền xem bảng công này');
  }

  private stateFor(record: { checkOutAt: Date | null; status: AttendanceStatus }) {
    if (record.checkOutAt || record.status === AttendanceStatus.CHECKED_OUT || record.status === AttendanceStatus.MISSING) return 'CHECKED_OUT';
    return 'CHECKED_IN';
  }

  private toAttendanceSummary(record: Prisma.AttendanceRecordGetPayload<{ include: ReturnType<AttendanceService['attendanceInclude']> }>) {
    return {
      id: record.id,
      userId: record.userId,
      departmentId: record.departmentId,
      shiftAssignmentId: record.shiftAssignmentId,
      workDate: record.workDate,
      checkInAt: record.checkInAt,
      checkOutAt: record.checkOutAt,
      status: record.status,
      notes: record.notes,
      department: (record as any).department ?? null,
      shiftAssignment: record.shiftAssignment,
      photo: record.photoFile ? { fileId: record.photoFile.id, fileUrl: record.photoFile.fileUrl } : null,
      liveProofPhotos: (record as any).liveProofPhotos ?? [],
      user: (record as any).user,
    };
  }

  private async locationFromRecord(record: Prisma.AttendanceRecordGetPayload<{ include: ReturnType<AttendanceService['attendanceInclude']> }>) {
    const gps = record.verifications.find((verification) => verification.type === AttendanceVerificationType.GPS);
    const metadata = gps?.metadata && typeof gps.metadata === 'object' && !Array.isArray(gps.metadata)
      ? gps.metadata as { attendanceLocationId?: string }
      : null;
    if (!metadata?.attendanceLocationId) return null;
    const location = await this.prisma.attendanceLocation.findUnique({
      where: { id: metadata.attendanceLocationId },
      select: { id: true, name: true, latitude: true, longitude: true, radiusMeters: true, branchId: true },
    });
    return location
      ? {
        ...location,
        latitude: Number(location.latitude),
        longitude: Number(location.longitude),
      }
      : null;
  }

  private toAttendanceDetail(
    record: Prisma.AttendanceRecordGetPayload<{ include: ReturnType<AttendanceService['attendanceInclude']> }>,
    attendanceLocation: Awaited<ReturnType<AttendanceService['locationFromRecord']>>,
  ) {
    const shift = record.shiftAssignment?.shift;
    const scheduledStart = shift ? this.shiftDateTime(record.workDate, shift.startTime) : null;
    const scheduledEnd = shift ? this.shiftEndDateTime(record.workDate, shift.startTime, shift.endTime) : null;
    const isRecordMissingCheckout = record.status === AttendanceStatus.MISSING || !record.checkOutAt || (record.checkOutAt && this.minutesBetween(record.checkInAt, record.checkOutAt) > 16 * 60);
    const workedMinutes = (!isRecordMissingCheckout && record.checkOutAt) ? this.minutesBetween(record.checkInAt, record.checkOutAt) : 0;
    return {
      ...this.toAttendanceSummary(record),
      scheduledStartAt: scheduledStart,
      scheduledEndAt: scheduledEnd,
      workedMinutes,
      lateMinutes: scheduledStart ? Math.max(0, this.minutesBetween(scheduledStart, record.checkInAt)) : 0,
      earlyLeaveMinutes: record.checkOutAt && scheduledEnd ? Math.max(0, this.minutesBetween(record.checkOutAt, scheduledEnd)) : 0,
      overtimeMinutes: record.checkOutAt && scheduledEnd ? Math.max(0, this.minutesBetween(scheduledEnd, record.checkOutAt)) : 0,
      gps: {
        checkInLatitude: record.checkInLatitude,
        checkInLongitude: record.checkInLongitude,
        checkOutLatitude: record.checkOutLatitude,
        checkOutLongitude: record.checkOutLongitude,
        attendanceLocation,
      },
      adjustmentSummary: record.adjustments.map((adjustment) => ({
        id: adjustment.id,
        status: adjustment.status,
        requestedCheckInAt: adjustment.requestedCheckInAt,
        requestedCheckOutAt: adjustment.requestedCheckOutAt,
        reason: adjustment.reason,
        decidedAt: adjustment.decidedAt,
      })),
    };
  }

  private minutesBetween(start: Date, end: Date): number {
    return Math.max(0, Math.floor((end.getTime() - start.getTime()) / 60_000));
  }

  private paginate<T>(items: T[], total: number, page: number, limit: number) {
    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  @Cron('*/30 * * * *')
  async handleMissingCheckOuts() {
    const now = new Date();

    const today = this.businessTime.startOfBusinessDate(this.businessTime.businessDateString());

    // Tìm các bản ghi đang ở trạng thái CHECKED_IN
    const activeRecords = await this.prisma.attendanceRecord.findMany({
      where: { status: AttendanceStatus.CHECKED_IN, checkOutAt: null },
      include: { shiftAssignment: { include: { shift: true } }, department: true }
    });

    for (const record of activeRecords) {
      const isLive = Boolean(
        (record.department?.name && record.department.name.toLowerCase().includes('live')) ||
        (record.department?.code && record.department.code.toLowerCase().includes('live'))
      );

      // Phòng ban thường: Quá 0:00 (12h đêm) của ngày làm việc mà chưa check-out -> Tự động đóng ca thành MISSING
      if (!isLive && record.workDate.getTime() < today.getTime()) {
        await this.prisma.attendanceRecord.update({
          where: { id: record.id },
          data: {
            status: AttendanceStatus.MISSING,
            notes: 'Hệ thống tự động đóng ca (Quên check-out qua 12h đêm), 0 công',
          },
        });
        continue;
      }

      // Tùy chọn 1: Nếu thời gian hiện tại đã quá 24h kể từ lúc check-in, force MISSING luôn
      if (now.getTime() - record.checkInAt.getTime() > 24 * 60 * 60 * 1000) {
        await this.prisma.attendanceRecord.update({
          where: { id: record.id },
          data: { status: AttendanceStatus.MISSING, latePenaltyAmount: null, notes: 'Hệ thống tự động đóng ca do quên check-out quá 24h (0 công)' }
        });
        continue;
      }

      // Tùy chọn 2: Reset trước ca làm tiếp theo 1h30p
      const nextAssignment = await this.prisma.shiftAssignment.findFirst({
        where: { userId: record.userId, workDate: { gte: record.workDate } },
        include: { shift: true },
        orderBy: { workDate: 'asc' }
      });

      if (nextAssignment) {
        let isNextShift = false;
        if (nextAssignment.id !== record.shiftAssignmentId) {
          isNextShift = true;
        } else {
          // Lấy ca tiếp theo sau ca này
          const subsequentAssignment = await this.prisma.shiftAssignment.findFirst({
            where: { userId: record.userId, workDate: { gt: record.workDate } },
            include: { shift: true },
            orderBy: { workDate: 'asc' }
          });
          if (subsequentAssignment) {
            Object.assign(nextAssignment, subsequentAssignment);
            isNextShift = true;
          }
        }

        if (isNextShift && nextAssignment.shift?.startTime) {
          const [sh, sm] = nextAssignment.shift.startTime.split(':').map(Number);
          const nextShiftStartTime = new Date(nextAssignment.workDate);
          nextShiftStartTime.setHours(sh || 0, sm || 0, 0, 0);

          // 1h 30m = 90 minutes
          const timeUntilNextShift = (nextShiftStartTime.getTime() - now.getTime()) / 60000;
          if (timeUntilNextShift <= 90 && timeUntilNextShift > 0) {
            await this.prisma.attendanceRecord.update({
              where: { id: record.id },
              data: { status: AttendanceStatus.MISSING, latePenaltyAmount: null, notes: 'Hệ thống reset do quên check-out trước ca mới (0 công)' }
            });
          }
        }
      }
    }
  }

  async getMyMonthlyTimesheet(actor: AuthenticatedUser, query: TimesheetQueryDto) {
    const now = new Date();
    const month = query.month ? Number(query.month) : now.getMonth() + 1;
    const year = query.year ? Number(query.year) : now.getFullYear();

    return this.calculateMonthlyTimesheetForUser(actor.userId, month, year);
  }

  async getCompanyMonthlyTimesheet(actor: AuthenticatedUser, query: TimesheetQueryDto) {
    const now = new Date();
    const month = query.month ? Number(query.month) : now.getMonth() + 1;
    const year = query.year ? Number(query.year) : now.getFullYear();

    const visibleDepartmentIds = await this.relevantDepartmentIds(actor);
    let departmentFilter: Prisma.DepartmentMemberWhereInput | undefined = undefined;
    if (query.departmentId) {
      if (visibleDepartmentIds !== null && !visibleDepartmentIds.includes(query.departmentId)) {
        throw forbidden('FORBIDDEN_DEPARTMENT_SCOPE', 'Bạn không có quyền truy cập phòng ban này');
      }
      departmentFilter = { departmentId: query.departmentId, leftAt: null };
    } else if (visibleDepartmentIds !== null) {
      departmentFilter = {
        departmentId: {
          in: visibleDepartmentIds.length > 0 ? visibleDepartmentIds : ['00000000-0000-0000-0000-000000000000'],
        },
        leftAt: null,
      };
    }

    const whereUser: Prisma.UserWhereInput = {
      isActive: true,
      deletedAt: null,
      ...(departmentFilter ? { departmentLinks: { some: departmentFilter } } : {}),
      ...(query.search
        ? {
            OR: [
              { profile: { fullName: { contains: query.search, mode: 'insensitive' } } },
              { userCode: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const users = await this.prisma.user.findMany({
      where: whereUser,
      include: {
        profile: { include: { position: true } },
        departmentLinks: {
          where: { leftAt: null },
          orderBy: [{ isPrimary: 'desc' }, { joinedAt: 'desc' }],
          include: { department: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const results = await Promise.all(
      users.map(async (u) => {
        const timesheet = await this.calculateMonthlyTimesheetForUser(u.id, month, year);
        return {
          userId: u.id,
          userCode: u.userCode,
          fullName: u.profile?.fullName || 'Nhân sự',
          departmentName: u.departmentLinks?.[0]?.department?.name || 'Chưa có phòng ban',
          positionName: u.profile?.position?.name || 'Nhân viên',
          ...timesheet,
        };
      }),
    );

    return {
      month,
      year,
      totalEmployees: results.length,
      items: results,
    };
  }

  async calculateMonthlyTimesheetForUser(userId: string, month: number, year: number) {
    const startDate = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    const daysInMonth = new Date(year, month, 0).getDate();

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: { include: { position: true } },
        departmentLinks: {
          where: { leftAt: null },
          orderBy: [{ isPrimary: 'desc' }, { joinedAt: 'desc' }],
          include: {
            department: {
              include: {
                overtimeConfig: true,
              },
            },
          },
        },
      },
    });

    // Hệ số OT theo từng phòng ban (mặc định 1.5)
    const departmentOtMultiplier = Number(
      user?.departmentLinks?.[0]?.department?.overtimeConfig?.weekdayMultiplier || 1.5,
    );

    // Lấy danh sách chấm công trong tháng
    const records = await this.prisma.attendanceRecord.findMany({
      where: {
        userId,
        workDate: { gte: startDate, lte: endDate },
      },
      include: {
        shiftAssignment: { include: { shift: true } },
      },
      orderBy: { workDate: 'asc' },
    });

    // Lấy đơn nghỉ phép đã duyệt trong tháng
    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        userId,
        status: 'APPROVED',
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
      include: { leaveType: true },
    });

    // Lấy đơn tăng ca, sửa công và công tác đã duyệt trong tháng
    const [ots, liveOtReports, approvedAdjustments, approvedAdjustmentRequests, approvedBusinessTrips] = await Promise.all([
      this.prisma.overtimeRequest.findMany({
        where: {
          userId,
          status: 'APPROVED',
          workDate: { gte: startDate, lte: endDate },
        },
      }),
      this.prisma.otReport.findMany({
        where: {
          userId,
          status: 'APPROVED',
          otDate: { gte: startDate, lte: endDate },
        },
      }),
      this.prisma.attendanceAdjustment.findMany({
        where: {
          userId,
          status: 'APPROVED',
        },
      }),
      this.prisma.employeeRequest.findMany({
        where: {
          userId,
          type: 'ATTENDANCE_ADJUSTMENT',
          status: 'APPROVED',
        },
      }),
      this.prisma.employeeRequest.findMany({
        where: {
          userId,
          type: EmployeeRequestType.BUSINESS_TRIP,
          status: EmployeeRequestStatus.APPROVED,
        },
      }),
    ]);

    const isLiveDepartment = (user?.departmentLinks || []).some((m: any) =>
      Boolean(
        (m.department?.name && m.department.name.toLowerCase().includes('live')) ||
        (m.department?.code && m.department.code.toLowerCase().includes('live')),
      ),
    );

    let standardWorkingDays = 26; // Mặc định 26 ngày công chuẩn
    let actualWorkingDays = 0;
    let paidLeaveDays = 0;
    let unpaidLeaveDays = 0;
    let totalWorkedMinutes = 0;
    let totalSurplusMinutes = 0;
    let totalRawSurplusMinutes = 0;
    let totalLateMinutes = 0;
    let totalEarlyMinutes = 0;
    let totalOtMinutes = 0;

    // Tính nghỉ phép
    for (const leave of leaves) {
      if (leave.leaveType.isPaid) {
        paidLeaveDays += Number(leave.totalDays);
      } else {
        unpaidLeaveDays += Number(leave.totalDays);
      }
    }

    // Tính tăng ca từ đơn duyệt chuẩn (nếu là phòng Live và ngày đó đã có OtReport được duyệt thì ưu tiên OtReport, tránh cộng trùng)
    for (const ot of ots) {
      const otDateStr = ot.workDate.toISOString().slice(0, 10);
      if (isLiveDepartment && liveOtReports.some((lot) => lot.otDate.toISOString().slice(0, 10) === otDateStr && lot.validOtMinutes > 0)) {
        continue;
      }
      const mins = Math.max(0, Math.floor((ot.endAt.getTime() - ot.startAt.getTime()) / 60000));
      totalOtMinutes += mins;
    }

    // Tính tăng ca từ Báo cáo OT phòng Live đã duyệt
    for (const lot of liveOtReports) {
      if (lot.validOtMinutes > 0) {
        totalOtMinutes += lot.validOtMinutes;
      }
    }

    const todayVnStr = this.businessTime.businessDateString(new Date());

    // Map records by day string YYYY-MM-DD
    const recordMap = new Map<string, typeof records[0]>();
    const recordsByDayMap = new Map<string, typeof records>();
    for (const r of records) {
      const dStr = r.workDate.toISOString().slice(0, 10);
      recordMap.set(dStr, r);
      const list = recordsByDayMap.get(dStr) || [];
      list.push(r);
      recordsByDayMap.set(dStr, list);
      if (r.lateMinutes) totalLateMinutes += r.lateMinutes;
    }

    // Xây dựng danh sách chi tiết từng ngày
    const dailyRecords = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const currentD = new Date(Date.UTC(year, month - 1, day));
      const dStr = currentD.toISOString().slice(0, 10);
      const dayOfWeek = currentD.getUTCDay(); // 0: CN, 1: T2, ...
      const isSunday = dayOfWeek === 0;
      const isPastDay = dStr < todayVnStr;

      const record = recordMap.get(dStr);
      const dayRecordsList = recordsByDayMap.get(dStr) || [];
      let dayLiveValidMinutes = 0;
      const validLiveIntervals: Array<{ startMs: number; endMs: number }> = [];
      if (isLiveDepartment && dayRecordsList.length > 0) {
        for (const r of dayRecordsList) {
          if (
            r.checkOutAt &&
            r.status !== AttendanceStatus.MISSING &&
            !r.notes?.toLowerCase().includes('đóng ca') &&
            !r.notes?.toLowerCase().includes('quên check-out')
          ) {
            const diffMins = Math.floor((r.checkOutAt.getTime() - r.checkInAt.getTime()) / 60000);
            if (diffMins > 0 && diffMins <= 16 * 60) {
              dayLiveValidMinutes += diffMins;
              validLiveIntervals.push({ startMs: r.checkInAt.getTime(), endMs: r.checkOutAt.getTime() });
            }
          }
        }
      }
      const calcOtOverlapMins = (otStartMs: number, otEndMs: number, maxCapMins?: number) => {
        if (!isLiveDepartment || validLiveIntervals.length === 0 || otEndMs <= otStartMs) return 0;
        let overlap = 0;
        for (const iv of validLiveIntervals) {
          const s = Math.max(iv.startMs, otStartMs);
          const e = Math.min(iv.endMs, otEndMs);
          if (e > s) overlap += Math.floor((e - s) / 60000);
        }
        return maxCapMins !== undefined ? Math.min(overlap, maxCapMins) : overlap;
      };
      let dayOtMinutes = 0;
      let dayOverlapOtMinutes = 0;
      const dayLiveOts = liveOtReports.filter((lot) => lot.otDate.toISOString().slice(0, 10) === dStr);
      for (const lot of dayLiveOts) {
        if (lot.validOtMinutes > 0) {
          dayOtMinutes += lot.validOtMinutes;
          if (lot.startTime && lot.endTime) {
            dayOverlapOtMinutes += calcOtOverlapMins(lot.startTime.getTime(), lot.endTime.getTime(), lot.validOtMinutes);
          } else {
            dayOverlapOtMinutes += lot.validOtMinutes;
          }
        }
      }
      if (!isLiveDepartment || dayOtMinutes === 0) {
        const dayOts = ots.filter((o) => o.workDate.toISOString().slice(0, 10) === dStr);
        for (const ot of dayOts) {
          const otMins = Math.max(0, Math.floor((ot.endAt.getTime() - ot.startAt.getTime()) / 60000));
          dayOtMinutes += otMins;
          dayOverlapOtMinutes += calcOtOverlapMins(ot.startAt.getTime(), ot.endAt.getTime(), otMins);
        }
      }
      const dayOtHours = dayOtMinutes / 60;

      const dayLeave = leaves.find(
        (l) => l.startDate.toISOString().slice(0, 10) <= dStr && l.endDate.toISOString().slice(0, 10) >= dStr,
      );

      // Kiểm tra xem ngày này có đơn điều chỉnh/giải trình check-out được APPROVED không
      const approvedAdj = approvedAdjustments.find(
        (a) => a.attendanceRecordId === record?.id || (a.requestedCheckOutAt && a.requestedCheckOutAt.toISOString().slice(0, 10) === dStr),
      );
      const approvedAdjReq = approvedAdjustmentRequests.find((r) => {
        const meta: any = r.attachmentMetadata;
        return r.referenceId === record?.id || (meta && typeof meta === 'object' && meta.workDate === dStr);
      });

      const isApprovedAdj = Boolean(approvedAdj || approvedAdjReq);
      const isCorruptedOut = Boolean(
        record?.checkOutAt && (
          (record.checkOutAt.getTime() - record.checkInAt.getTime()) > 16 * 3600000 ||
          (!isLiveDepartment && record.checkOutAt.toISOString().slice(0, 10) !== dStr) ||
          record.status === AttendanceStatus.MISSING ||
          record.notes?.toLowerCase().includes('đóng ca') ||
          record.notes?.toLowerCase().includes('quên check-out')
        )
      );
      const hasValidRecordCheckOut = Boolean(record?.checkOutAt && !isCorruptedOut);

      let checkInIso = record?.checkInAt ? record.checkInAt.toISOString() : null;
      let checkOutIso = record?.checkOutAt ? record.checkOutAt.toISOString() : null;
      let dayNotes = record?.notes || null;
      let dayStatus: string = record ? record.status : dayLeave ? 'LEAVE' : isSunday ? 'WEEKEND' : 'NO_RECORD';

      if (record) {
        if (isApprovedAdj) {
          // Có đơn giải trình được duyệt -> 1 công, lấy giờ ra theo giải trình
          actualWorkingDays += 1;
          dayStatus = 'ADJUSTED';
          const reqOut = approvedAdj?.requestedCheckOutAt || (approvedAdjReq?.attachmentMetadata as any)?.requestedCheckOutAt || (approvedAdjReq?.attachmentMetadata as any)?.endTime;
          if (reqOut) checkOutIso = new Date(reqOut).toISOString();
          dayNotes = dayNotes ? `${dayNotes} | Đã duyệt đơn bổ sung check-out (1 công)` : 'Đã duyệt đơn bổ sung check-out (1 công)';
        } else if (isPastDay && (!hasValidRecordCheckOut || isCorruptedOut)) {
          // Ca ngày trước quên check-out không có giải trình duyệt -> Miss Checkout: 0 công, 0 giờ
          checkOutIso = null;
          dayStatus = 'MISSING_CHECKOUT';
          dayNotes = 'Quên check-out (0 công)';
        } else if (hasValidRecordCheckOut) {
          if (isLiveDepartment) {
            // Tính công dựa trên giờ chính thức sau khi trừ phần OT giao nhau (ngưỡng >= 290 phút = 4h50p; miễn tạm 14/12 và 17-20/12/2026)
            const rawOfficialForCong = Math.min(dayLiveValidMinutes, 300);
            const rawSurplusForCong = Math.max(0, dayLiveValidMinutes - 300);
            const otExcessForCong = Math.max(0, dayOverlapOtMinutes - rawSurplusForCong);
            const finalOfficialForCong = Math.max(0, rawOfficialForCong - otExcessForCong);
            if (isLiveMinExemptDate(dStr) || finalOfficialForCong >= 290) {
              actualWorkingDays += 1;
            } else {
              const h = Math.floor(finalOfficialForCong / 60);
              const m = finalOfficialForCong % 60;
              const liveNote = `Chưa đủ 4h50p ca Live (${h}h${String(m).padStart(2, '0')}p / 4h50p - 0 công)`;
              dayNotes = dayNotes ? `${dayNotes} | ${liveNote}` : liveNote;
            }
          } else {
            actualWorkingDays += 1;
          }
          dayStatus = record.status === AttendanceStatus.MISSING ? 'CHECKED_OUT' : record.status;
        } else {
          // Hôm nay, ca đang diễn ra
          dayStatus = 'CHECKED_IN';
        }
      }

      // Kiểm tra xem ngày này có đơn đi công tác được duyệt không
      const businessTrip = approvedBusinessTrips.find((b) => {
        const meta: any = b.attachmentMetadata || {};
        const fromStr = meta.fromDate
          ? (typeof meta.fromDate === 'string' ? meta.fromDate.slice(0, 10) : new Date(meta.fromDate).toISOString().slice(0, 10))
          : null;
        const toStr = meta.toDate
          ? (typeof meta.toDate === 'string' ? meta.toDate.slice(0, 10) : new Date(meta.toDate).toISOString().slice(0, 10))
          : fromStr;
        if (!fromStr) return false;
        return dStr >= fromStr && dStr <= (toStr || fromStr);
      });

      if (businessTrip) {
        const tripMeta: any = businessTrip.attachmentMetadata || {};
        const parseTripTimeStr = (timeVal: any, fallback: string) => {
          if (!timeVal) return fallback;
          if (typeof timeVal === 'string') {
            if (timeVal.includes('T') || timeVal.includes('Z')) {
              const d = new Date(timeVal);
              if (!isNaN(d.getTime())) {
                const vnHours = (d.getUTCHours() + 7) % 24;
                return `${String(vnHours).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
              }
            }
            if (timeVal.includes(':')) {
              const parts = timeVal.split(':');
              return `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}`;
            }
          }
          return fallback;
        };

        const tStart = parseTripTimeStr(tripMeta.startTime, '09:00');
        const tEnd = parseTripTimeStr(tripMeta.endTime, '17:30');

        const [tsh, tsm] = tStart.split(':').map(Number);
        const [teh, tem] = tEnd.split(':').map(Number);

        const tripInD = new Date(currentD);
        tripInD.setUTCHours(tsh - 7, tsm, 0, 0);

        const tripOutD = new Date(currentD);
        if (teh === 0 && tem === 0) {
          tripOutD.setUTCDate(tripOutD.getUTCDate() + 1);
          tripOutD.setUTCHours(0 - 7, 0, 0, 0);
        } else {
          tripOutD.setUTCHours(teh - 7, tem, 0, 0);
        }

        checkInIso = tripInD.toISOString();
        checkOutIso = tripOutD.toISOString();

        if (dayStatus !== 'ADJUSTED' && !hasValidRecordCheckOut) {
          actualWorkingDays += 1;
        }
        dayStatus = 'ADJUSTED';
        const loc = tripMeta.location || '';
        const purpose = tripMeta.purpose || businessTrip.content || '';
        const tripNote = `Công tác: ${loc || 'Bên ngoài'}${purpose ? ` (${purpose})` : ''}`;
        dayNotes = dayNotes ? (dayNotes.includes('Công tác') ? dayNotes : `${dayNotes} | ${tripNote}`) : tripNote;
      }

      let dayWorkedMins = 0;
      let daySurplusMins = 0;
      let dayRawSurplusMins = 0;
      if (isLiveDepartment && dayLiveValidMinutes > 0 && dayStatus !== 'MISSING_CHECKOUT' && !businessTrip) {
        // Giờ làm chính thức tối đa 5 tiếng (300 phút); phần vượt > 300p tách sang bảng phút dư
        const rawOfficialMins = Math.min(dayLiveValidMinutes, 300);
        const rawSurplusMins = Math.max(0, dayLiveValidMinutes - 300);
        // Trừ phần OT giao nhau với giờ chấm công vào phút dư trước, phần OT dư còn lại trừ tiếp vào giờ chính thức
        const otDeductFromSurplus = Math.min(rawSurplusMins, dayOverlapOtMinutes);
        daySurplusMins = rawSurplusMins - otDeductFromSurplus;
        const otExcess = Math.max(0, dayOverlapOtMinutes - rawSurplusMins);
        dayWorkedMins = Math.max(0, rawOfficialMins - otExcess);
        dayRawSurplusMins = rawSurplusMins;
      } else if (checkOutIso && checkInIso && dayStatus !== 'MISSING_CHECKOUT') {
        const diff = Math.floor((new Date(checkOutIso).getTime() - new Date(checkInIso).getTime()) / 60000);
        if (diff > 0 && diff <= 16 * 60) {
          dayWorkedMins = diff;
        }
      }
      totalWorkedMinutes += dayWorkedMins;
      totalSurplusMinutes += daySurplusMins;
      totalRawSurplusMinutes += dayRawSurplusMins;

      dailyRecords.push({
        date: dStr,
        dayOfWeek: isSunday ? 'CN' : `T${dayOfWeek + 1}`,
        isSunday,
        checkInAt: checkInIso,
        checkOutAt: checkOutIso,
        status: dayStatus,
        shiftName: record?.shiftAssignment?.shift?.name || (isSunday ? 'Ngày nghỉ' : 'Ca hành chính'),
        lateMinutes: record?.lateMinutes || 0,
        otHours: Number(dayOtHours.toFixed(1)),
        otMinutes: dayOtMinutes,
        otDeductMinutes: dayOverlapOtMinutes,
        workedHours: Number((dayWorkedMins / 60).toFixed(1)),
        workedMinutes: dayWorkedMins,
        surplusMinutes: daySurplusMins,
        rawSurplusMinutes: dayRawSurplusMins,
        leaveTitle: dayLeave ? dayLeave.leaveType.name : null,
        notes: dayNotes,
      });
    }

    const otHours = Number((totalOtMinutes / 60).toFixed(1));

    // Lấy ảnh bảng công chốt chính thức gần nhất từ Leader HR (ưu tiên ảnh riêng của nhân sự này)
    const specificImageLog = await this.prisma.auditLog.findFirst({
      where: {
        action: 'TIMESHEET_OFFICIAL_IMAGE',
        entityId: userId,
      },
      orderBy: { createdAt: 'desc' },
    });
    const imageLog = specificImageLog || await this.prisma.auditLog.findFirst({
      where: {
        action: 'TIMESHEET_OFFICIAL_IMAGE',
        entityId: null,
      },
      orderBy: { createdAt: 'desc' },
    });

    let finalOfficialImageUrl: string | null = null;
    let officialWorkingDays: number | null = null;

    if (imageLog?.metadata && typeof imageLog.metadata === 'object') {
      const meta = imageLog.metadata as any;
      if (meta.month === month && meta.year === year) {
        finalOfficialImageUrl = meta.imageUrl || null;
        officialWorkingDays = meta.officialWorkingDays !== undefined ? Number(meta.officialWorkingDays) : null;
      }
    }

    return {
      month,
      year,
      standardWorkingDays,
      actualWorkingDays,
      officialWorkingDays: officialWorkingDays !== null ? officialWorkingDays : actualWorkingDays,
      finalOfficialImageUrl,
      paidLeaveDays,
      unpaidLeaveDays,
      isLiveDepartment,
      totalWorkedMinutes,
      totalWorkedHours: Number((totalWorkedMinutes / 60).toFixed(1)),
      totalSurplusMinutes,
      totalRawSurplusMinutes,
      totalLateMinutes,
      totalEarlyMinutes,
      otHours,
      totalOtMinutes,
      departmentOtMultiplier,
      dailyRecords,
    };
  }

  async uploadOfficialImage(actor: AuthenticatedUser, dto: UploadTimesheetImageDto) {
    const { userId, month, year, officialWorkingDays, note } = dto;
    const imageUrl = dto.imageUrl || dto.fileUrl;
    if (!imageUrl) {
      throw badRequest('IMAGE_URL_REQUIRED', 'imageUrl hoặc fileUrl là bắt buộc');
    }

    await this.prisma.auditLog.create({
      data: {
        actorUserId: actor.userId,
        action: 'TIMESHEET_OFFICIAL_IMAGE',
        entityType: 'TimesheetImage',
        entityId: userId || null,
        metadata: {
          month,
          year,
          imageUrl,
          officialWorkingDays,
          note,
        },
      },
    });

    // Gửi thông báo đến nhân sự
    try {
      let targetUserIds: string[] = [];
      if (userId) {
        targetUserIds = [userId];
      } else {
        const activeUsers = await this.prisma.user.findMany({
          where: { isActive: true, deletedAt: null },
          select: { id: true },
        });
        targetUserIds = activeUsers.map((u) => u.id);
      }

      const payload = await this.notifications.createForUsers(this.prisma, targetUserIds, {
        type: NotificationType.SYSTEM,
        title: `Bảng chấm công tháng ${month}/${year}`,
        body: `HR đã cập nhật ảnh bảng công chốt chính thức tháng ${month}/${year}. Vui lòng vào kiểm tra.`,
        metadata: {
          screen: 'MonthlyTimesheet',
          month,
          year,
          type: 'TIMESHEET_OFFICIAL_IMAGE',
        },
      });
      if (payload) {
        this.notifications.emitCreated(payload);
      }
    } catch (e) {
      // Do not fail upload if notification fails
    }

    return {
      success: true,
      message: 'Đã lưu ảnh bảng công chốt chính thức thành công',
      imageUrl,
      month,
      year,
    };
  }

  async importMonthlyTimesheet(actor: AuthenticatedUser, dto: ImportTimesheetDto) {
    const { month, year, items } = dto;
    if (!items || items.length === 0) {
      throw badRequest('EMPTY_TIMESHEET_ITEMS', 'Danh sách nhân sự chấm công không được để trống');
    }

    let successCount = 0;
    const errors: string[] = [];

    await this.prisma.$transaction(async (tx) => {
      for (const item of items) {
        const user = await tx.user.findFirst({
          where: { userCode: item.userCode, deletedAt: null },
        });
        if (!user) {
          errors.push(`Mã NV ${item.userCode} không tồn tại`);
          continue;
        }

        // Tạo audit log ghi nhận cập nhật công
        await tx.auditLog.create({
          data: {
            actorUserId: actor.userId,
            action: 'TIMESHEET_IMPORTED',
            entityType: 'User',
            entityId: user.id,
            metadata: {
              month,
              year,
              standardWorkingDays: item.standardWorkingDays,
              actualWorkingDays: item.actualWorkingDays,
              paidLeaveDays: item.paidLeaveDays,
              unpaidLeaveDays: item.unpaidLeaveDays,
              otHours: item.otHours,
              lateMinutes: item.lateMinutes,
              earlyMinutes: item.earlyMinutes,
              note: item.note,
            },
          },
        });
        successCount++;
      }
    });

    return {
      success: true,
      month,
      year,
      importedCount: successCount,
      errors: errors.length > 0 ? errors : undefined,
      message: `Đã import thành công bảng công tháng ${month}/${year} cho ${successCount} nhân sự.`,
    };
  }
}
