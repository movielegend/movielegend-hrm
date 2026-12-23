import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { badRequest, forbidden, notFound } from '../../common/utils/error.util';
import { PrismaService } from '../../database/prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { StorageService } from '../storage/storage.service';
import { UpdateFaceDto, UpdateMeDto, ValidateFacePoseDto } from './dto/update-me.dto';
import { DEFAULT_PINNED_APPS, UpdatePinnedAppsDto } from './dto/update-pinned-apps.dto';
import { FacePoseType, UploadPurpose, UploadedFileStatus } from '@prisma/client';
// imports
import { RealtimeEventsService } from '../realtime/realtime-events.service';

import { FaceVerificationService } from '../face/services/face-verification.service';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: UploadsService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeEventsService,
    private readonly faceVerification: FaceVerificationService,
  ) { }

  async updateMe(dto: UpdateMeDto, actor: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ 
        where: { id: actor.userId },
        include: { profile: true }
      });
      if (!user) throw notFound('USER_NOT_FOUND', 'Người dùng không tồn tại');

      const targetFullName = (dto.fullName || dto.name)?.trim();
      const cleanedPhone = dto.phone ? dto.phone.trim() : undefined;
      const cleanedEmail = dto.email !== undefined ? (dto.email?.trim() || null) : undefined;

      if (cleanedPhone && cleanedPhone !== user.phone) {
        const existingPhone = await tx.user.findUnique({ where: { phone: cleanedPhone } });
        if (existingPhone) throw badRequest('PHONE_ALREADY_EXISTS', 'Số điện thoại này đã được sử dụng bởi tài khoản khác');
      }

      if (cleanedEmail && cleanedEmail !== user.email) {
        const existingEmail = await tx.user.findUnique({ where: { email: cleanedEmail } });
        if (existingEmail) throw badRequest('EMAIL_ALREADY_EXISTS', 'Email này đã được sử dụng bởi tài khoản khác');
      }

      // Nếu có cập nhật Avatar mới và Avatar cũ tồn tại, thì trích xuất key và xóa rác
      if (dto.avatarUrl !== undefined && user.profile?.avatarUrl && dto.avatarUrl !== user.profile.avatarUrl) {
        const oldKey = this.storage.extractKeyFromUrl(user.profile.avatarUrl);
        if (oldKey) {
          await this.storage.delete(oldKey).catch(e => console.error(`Failed to delete old avatar ${oldKey}`, e));
        }
      }

      const profileUpdate: any = {};
      if (dto.avatarUrl !== undefined) {
        profileUpdate.avatarUrl = dto.avatarUrl;
      }
      if (dto.idCardFrontUrl !== undefined) {
        profileUpdate.idCardFrontUrl = dto.idCardFrontUrl;
      }
      if (dto.idCardBackUrl !== undefined) {
        profileUpdate.idCardBackUrl = dto.idCardBackUrl;
      }
      if (targetFullName !== undefined && targetFullName !== '') {
        profileUpdate.fullName = targetFullName;
      }

      const updatedUser = await tx.user.update({
        where: { id: actor.userId },
        data: {
          ...(cleanedPhone ? { phone: cleanedPhone } : {}),
          ...(cleanedEmail !== undefined ? { email: cleanedEmail } : {}),
          ...(Object.keys(profileUpdate).length > 0
            ? {
              profile: {
                upsert: {
                  update: profileUpdate,
                  create: {
                    fullName: targetFullName || 'Người dùng',
                    avatarUrl: dto.avatarUrl,
                    idCardFrontUrl: dto.idCardFrontUrl,
                    idCardBackUrl: dto.idCardBackUrl,
                    idCardNumber: `USER_${actor.userId}`,
                  },
                },
              },
            }
            : {}),
        },
        include: { profile: true },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'user.profile.update',
          entityType: 'User',
          entityId: actor.userId,
          metadata: { ...dto },
        },
      });

      const { passwordHash: _hash, ...safeUser } = updatedUser;

      // Phát sự kiện realtime để app nhận biết cập nhật (nếu đang online)
      this.realtime.emitToUser(actor.userId, 'user.profile.updated', safeUser);

      return safeUser;
    });
  }

  async updateMyFace(dto: UpdateFaceDto, actor: AuthenticatedUser) {
    const requiredPoses = [FacePoseType.FRONT, FacePoseType.LEFT, FacePoseType.RIGHT];
    const providedPoses = dto.faceImages.map((img) => img.pose);
    const missingPoses = requiredPoses.filter((pose) => !providedPoses.includes(pose));
    if (missingPoses.length > 0) {
      throw badRequest('MISSING_FACE_IMAGES', `Thiếu ảnh khuôn mặt: ${missingPoses.join(', ')}`);
    }

    // Verify that every image contains a real, detectable face
    for (const img of dto.faceImages) {
      let buf: Buffer | undefined;
      const storageKey = this.storage.extractKeyFromUrl(img.imageUrl) || img.imageUrl;
      try {
        buf = await this.storage.read(storageKey);
      } catch {}
      if (!buf && img.imageUrl.startsWith('http')) {
        const resp = await fetch(img.imageUrl);
        if (resp.ok) buf = Buffer.from(await resp.arrayBuffer());
      }
      if (buf) {
        const check = await this.faceVerification.validateFacePose(buf, img.pose);
        if (!check.valid && check.error === 'NO_FACE') {
          throw badRequest('INVALID_FACE_IMAGE', `Không phát hiện khuôn mặt người trong ảnh góc ${img.pose}. Vui lòng thử lại.`);
        }
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: actor.userId },
        include: { faceProfile: true },
      });
      if (!user) throw notFound('USER_NOT_FOUND', 'Người dùng không tồn tại');

      let faceProfileId = user.faceProfile?.id;

      if (faceProfileId) {
        // Delete old physical images
        const oldImages = await tx.faceRegistrationImage.findMany({ where: { faceProfileId } });
        for (const img of oldImages) {
          const oldKey = this.storage.extractKeyFromUrl(img.imageUrl);
          if (oldKey) {
            await this.storage.delete(oldKey).catch(e => console.error(`Failed to delete old face image ${oldKey}`, e));
          }
        }

        // Delete old images from DB
        await tx.faceRegistrationImage.deleteMany({
          where: { faceProfileId },
        });
        // Auto-approve when updating
        await tx.faceProfile.update({
          where: { id: faceProfileId },
          data: { status: 'APPROVED' },
        });
      } else {
        // Create new face profile and auto-approve
        const newFaceProfile = await tx.faceProfile.create({
          data: { userId: actor.userId, status: 'APPROVED' },
        });
        faceProfileId = newFaceProfile.id;
      }

      // Insert new images
      await tx.faceRegistrationImage.createMany({
        data: dto.faceImages.map((img) => ({
          faceProfileId: faceProfileId!,
          pose: img.pose,
          imageUrl: img.imageUrl,
        })),
      });

      // Attach file ids if they are passed
      const rawFileIds = dto.faceImages.map((img) => img.fileId).filter(Boolean) as string[];
      const uniqueFileIds = Array.from(new Set(rawFileIds));
      if (uniqueFileIds.length > 0) {
        const files = await tx.uploadedFile.findMany({
          where: { id: { in: uniqueFileIds } },
          select: { id: true, status: true, uploadedById: true },
        });

        for (const file of files) {
          if (file.uploadedById && file.uploadedById !== actor.userId) {
            throw forbidden('UPLOAD_UNAUTHORIZED', 'Tệp tải lên không thuộc về tài khoản này');
          }
        }

        const tempFileIds = files
          .filter((f) => f.status === UploadedFileStatus.TEMPORARY)
          .map((f) => f.id);

        if (tempFileIds.length > 0) {
          await this.uploads.attachTemporaryFiles(tempFileIds, actor.userId, UploadPurpose.FACE_REGISTRATION, tx);
        }
      }

      // Clear user face cache
      this.faceVerification.clearUserCache(actor.userId);

      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'user.face.update',
          entityType: 'User',
          entityId: actor.userId,
          metadata: { faceProfileId },
        },
      });

      // Clear old cached face descriptor so next check-in reads the new face image
      this.faceVerification.clearUserCache(actor.userId);

      // Pre-warm the cache immediately in the background so check-in is instant (<0.4s)
      void this.faceVerification.warmUserCache(actor.userId, dto.faceImages);

      return { success: true, message: 'Cap nhat hinh anh thanh cong' };
    });
  }

  async validateFacePose(dto: ValidateFacePoseDto, actor: AuthenticatedUser) {
    let buffer: Buffer | undefined;

    if (dto.imageBase64) {
      const cleanBase64 = dto.imageBase64.replace(/^data:image\/\w+;base64,/, '');
      buffer = Buffer.from(cleanBase64, 'base64');
    } else if (dto.fileId) {
      const file = await this.prisma.uploadedFile.findUnique({ where: { id: dto.fileId } });
      if (file?.storageKey) {
        buffer = await this.storage.read(file.storageKey);
      }
    } else if (dto.imageUrl) {
      const storageKey = this.storage.extractKeyFromUrl(dto.imageUrl);
      if (storageKey) {
        buffer = await this.storage.read(storageKey).catch(() => undefined);
      }
      if (!buffer && dto.imageUrl.startsWith('http')) {
        const resp = await fetch(dto.imageUrl);
        if (resp.ok) buffer = Buffer.from(await resp.arrayBuffer());
      }
    }

    if (!buffer) {
      throw badRequest('IMAGE_REQUIRED', 'Vui lòng cung cấp dữ liệu hình ảnh để kiểm tra.');
    }

    const result = await this.faceVerification.validateFacePose(buffer, dto.pose);
    return {
      valid: result.valid,
      detectedPose: (result as any).detectedPose,
      error: (result as any).error,
      message: result.reason || (result.valid ? 'Khuôn mặt hợp lệ' : 'Khuôn mặt không hợp lệ'),
    };
  }

  async getMyPinnedApps(actor: AuthenticatedUser) {
    const pinned = await this.prisma.userPinnedApp.findMany({
      where: { userId: actor.userId },
      orderBy: { sortOrder: 'asc' },
    });

    if (!pinned || pinned.length === 0) {
      return {
        isCustomized: false,
        pinnedApps: DEFAULT_PINNED_APPS,
      };
    }

    return {
      isCustomized: true,
      pinnedApps: pinned.map((p) => p.appKey),
    };
  }

  async updateMyPinnedApps(dto: UpdatePinnedAppsDto, actor: AuthenticatedUser) {
    const uniqueKeys = Array.from(new Set(dto.appKeys.filter(Boolean)));
    if (uniqueKeys.length < 4) {
      throw badRequest('MIN_PINNED_APPS', 'Trang chủ cần tối thiểu 4 ứng dụng');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.userPinnedApp.deleteMany({
        where: { userId: actor.userId },
      });

      await tx.userPinnedApp.createMany({
        data: uniqueKeys.map((appKey, index) => ({
          userId: actor.userId,
          appKey,
          sortOrder: index,
        })),
      });
    });

    return {
      isCustomized: true,
      pinnedApps: uniqueKeys,
    };
  }

  async resetMyPinnedApps(actor: AuthenticatedUser) {
    await this.prisma.userPinnedApp.deleteMany({
      where: { userId: actor.userId },
    });

    return {
      isCustomized: false,
      pinnedApps: DEFAULT_PINNED_APPS,
    };
  }
}
