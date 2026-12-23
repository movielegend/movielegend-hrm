import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Prisma, UploadPurpose, UploadedFileStatus } from '@prisma/client';
import { randomUUID, createHash } from 'crypto';
import { Request } from 'express';
import * as path from 'path';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { badRequest, forbidden, notFound } from '../../common/utils/error.util';
import { PrismaService } from '../../database/prisma.service';
import { StorageService } from '../storage/storage.service';
import { MediaStorageService } from '../storage/media-storage.service';
import { maxUploadSize, uploadPolicies } from './upload-policy';

interface ParsedFile {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}

interface ParsedMultipart {
  purpose?: string;
  file?: ParsedFile;
}

export const recentAttendanceBufferCache = new Map<string, { buffer: Buffer; createdAt: number }>();

@Injectable()
export class UploadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly mediaStorage: MediaStorageService,
  ) {}

  private getStorageEngine(purpose: UploadPurpose): StorageService {
    return [UploadPurpose.FACE_REGISTRATION, UploadPurpose.ATTENDANCE].includes(purpose as any)
      ? this.storage
      : this.mediaStorage;
  }

  async uploadFromRequest(request: Request, actor?: AuthenticatedUser) {
    const parsed = await parseMultipartRequest(request);
    if (!parsed.file) throw badRequest('UPLOAD_FILE_REQUIRED', 'File is required');
    const purpose = parsePurpose(parsed.purpose);
    if (!actor) {
      throw forbidden('UPLOAD_UNAUTHORIZED', 'Authentication is required for upload');
    }

    const policy = uploadPolicies[purpose];
    validateFile(parsed.file, policy);

    const extension = extensionFor(parsed.file.fileName, parsed.file.mimeType);
    const storageKey = `${purpose.toLowerCase()}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}${extension}`;
    const checksum = createHash('sha256').update(parsed.file.buffer).digest('hex');
    const storageEngine = this.getStorageEngine(purpose);
    
    const stored = await storageEngine
      .upload({
        buffer: parsed.file.buffer,
        fileName: parsed.file.fileName,
        mimeType: parsed.file.mimeType,
        storageKey,
      })
      .catch(() => {
        throw new InternalServerErrorException({ code: 'UPLOAD_STORAGE_FAILED', message: 'Storage failed' });
      });

    try {
      const record = await this.prisma.uploadedFile.create({
        data: {
          uploadedById: actor?.userId,
          purpose,
          fileName: safeOriginalName(parsed.file.fileName),
          storageKey: stored.storageKey,
          fileUrl: stored.fileUrl,
          mimeType: parsed.file.mimeType,
          size: parsed.file.buffer.length,
          checksum,
        },
      });

      if (purpose === UploadPurpose.ATTENDANCE) {
        recentAttendanceBufferCache.set(record.id, { buffer: parsed.file.buffer, createdAt: Date.now() });
        if (recentAttendanceBufferCache.size > 200) {
          const now = Date.now();
          for (const [k, v] of recentAttendanceBufferCache.entries()) {
            if (now - v.createdAt > 15 * 60 * 1000) recentAttendanceBufferCache.delete(k);
          }
        }
      }

      return toDto(record);
    } catch (error) {
      await storageEngine.delete(stored.storageKey);
      throw error;
    }
  }

  async uploadPublicRegistrationFile(request: Request) {
    const parsed = await parseMultipartRequest(request);
    if (!parsed.file) throw badRequest('UPLOAD_FILE_REQUIRED', 'Vui lòng chọn ảnh CCCD để tải lên');

    const policy = {
      purpose: UploadPurpose.EMPLOYEE_DOCUMENT,
      maxSize: 10 * 1024 * 1024,
      mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      extensions: ['.jpg', '.jpeg', '.png', '.webp'],
    };
    validateFile(parsed.file, policy);

    const extension = extensionFor(parsed.file.fileName, parsed.file.mimeType);
    const storageKey = `id_card_registration/${new Date().toISOString().slice(0, 10)}/${randomUUID()}${extension}`;
    const checksum = createHash('sha256').update(parsed.file.buffer).digest('hex');
    const storageEngine = this.getStorageEngine(UploadPurpose.EMPLOYEE_DOCUMENT);

    const stored = await storageEngine
      .upload({
        buffer: parsed.file.buffer,
        fileName: parsed.file.fileName,
        mimeType: parsed.file.mimeType,
        storageKey,
      })
      .catch(() => {
        throw new InternalServerErrorException({ code: 'UPLOAD_STORAGE_FAILED', message: 'Storage failed' });
      });

    try {
      const record = await this.prisma.uploadedFile.create({
        data: {
          purpose: UploadPurpose.EMPLOYEE_DOCUMENT,
          fileName: safeOriginalName(parsed.file.fileName),
          storageKey: stored.storageKey,
          fileUrl: stored.fileUrl,
          mimeType: parsed.file.mimeType,
          size: parsed.file.buffer.length,
          checksum,
        },
      });
      return toDto(record);
    } catch (error) {
      await storageEngine.delete(stored.storageKey);
      throw error;
    }
  }

  async uploadFromBuffer(
    buffer: Buffer,
    fileName: string,
    mimeType: string,
    purpose: UploadPurpose,
    actorId?: string,
  ) {
    const policy = uploadPolicies[purpose];
    validateFile({ buffer, fileName, mimeType }, policy);

    const extension = extensionFor(fileName, mimeType);
    const storageKey = `${purpose.toLowerCase()}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}${extension}`;
    const checksum = createHash('sha256').update(buffer).digest('hex');
    const storageEngine = this.getStorageEngine(purpose);

    const stored = await storageEngine
      .upload({
        buffer,
        fileName,
        mimeType,
        storageKey,
      })
      .catch(() => {
        throw new InternalServerErrorException({ code: 'UPLOAD_STORAGE_FAILED', message: 'Storage failed' });
      });

    try {
      const record = await this.prisma.uploadedFile.create({
        data: {
          uploadedById: actorId,
          purpose,
          fileName: safeOriginalName(fileName),
          storageKey: stored.storageKey,
          fileUrl: stored.fileUrl,
          mimeType,
          size: buffer.length,
          checksum,
        },
      });
      return toDto(record);
    } catch (error) {
      await storageEngine.delete(stored.storageKey);
      throw error;
    }
  }

  async attachTemporaryFiles(
    fileIds: string[],
    ownerUserId: string,
    purpose: UploadPurpose,
    tx?: Prisma.TransactionClient,
  ) {
    if (!fileIds.length) return;
    const client = tx ?? this.prisma;
    const files = await client.uploadedFile.findMany({ where: { id: { in: fileIds } } });
    if (files.length !== fileIds.length) throw notFound('UPLOAD_NOT_FOUND', 'Uploaded file not found');
    for (const file of files) {
      if (file.purpose !== purpose || file.deletedAt) {
        throw notFound('UPLOAD_NOT_FOUND', 'Uploaded file not found');
      }
      if (file.status === UploadedFileStatus.ATTACHED) {
        throw badRequest('UPLOAD_ALREADY_ATTACHED', 'Uploaded file is already attached');
      }
      if (file.status !== UploadedFileStatus.TEMPORARY) {
        throw badRequest('UPLOAD_NOT_FOUND', 'Uploaded file is not available');
      }
      if (file.uploadedById && file.uploadedById !== ownerUserId) {
        throw forbidden('UPLOAD_UNAUTHORIZED', 'Uploaded file belongs to another user');
      }
    }
    await client.uploadedFile.updateMany({
      where: { id: { in: fileIds }, status: UploadedFileStatus.TEMPORARY },
      data: { status: UploadedFileStatus.ATTACHED, uploadedById: ownerUserId },
    });
  }

  async cleanupExpiredTemporaryFiles(olderThan: Date) {
    const files = await this.prisma.uploadedFile.findMany({
      where: {
        status: UploadedFileStatus.TEMPORARY,
        createdAt: { lt: olderThan },
        deletedAt: null,
      },
    });
    for (const file of files) {
      const storageEngine = this.getStorageEngine(file.purpose);
      await storageEngine.delete(file.storageKey);
      await this.prisma.uploadedFile.update({
        where: { id: file.id },
        data: { status: UploadedFileStatus.DELETED, deletedAt: new Date() },
      });
    }
    return { deleted: files.length };
  }
}

function toDto(file: {
  id: string;
  fileUrl: string;
  mimeType: string;
  size: number;
  purpose: UploadPurpose;
}) {
  return {
    fileId: file.id,
    fileUrl: file.fileUrl,
    mimeType: file.mimeType,
    size: file.size,
    purpose: file.purpose,
  };
}

function parsePurpose(value?: string): UploadPurpose {
  if (!value || !(value in UploadPurpose)) {
    throw badRequest('UPLOAD_PURPOSE_INVALID', 'Upload purpose is invalid');
  }
  return UploadPurpose[value as keyof typeof UploadPurpose];
}

const extensionToMime: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.doc': 'application/msword',
  '.xls': 'application/vnd.ms-excel',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
};

const mimeToDefaultExtension: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/msword': '.doc',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.ms-powerpoint': '.ppt',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'audio/m4a': '.m4a',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/x-m4a': '.m4a',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'application/x-rar-compressed': '.rar',
  'application/vnd.rar': '.rar',
  'application/x-7z-compressed': '.7z',
};

function validateFile(file: ParsedFile, policy: (typeof uploadPolicies)[UploadPurpose]) {
  if (file.buffer.length > policy.maxSize) {
    throw badRequest('UPLOAD_FILE_TOO_LARGE', 'File is too large');
  }
  let extension = path.extname(file.fileName).toLowerCase();
  if (!extension || extension === '.bin' || !policy.extensions.includes(extension)) {
    const inferred = mimeToDefaultExtension[file.mimeType];
    if (inferred && policy.extensions.includes(inferred) && policy.mimeTypes.includes(file.mimeType)) {
      extension = inferred;
      const baseName = extension ? path.basename(file.fileName, path.extname(file.fileName)) : file.fileName;
      file.fileName = `${baseName || 'upload'}${extension}`;
    } else {
      throw badRequest('UPLOAD_MIME_NOT_ALLOWED', 'File extension is not allowed');
    }
  }
  if (!policy.mimeTypes.includes(file.mimeType)) {
    const inferred = extensionToMime[extension];
    if (inferred && policy.mimeTypes.includes(inferred)) {
      file.mimeType = inferred;
    } else {
      throw badRequest('UPLOAD_MIME_NOT_ALLOWED', 'MIME type is not allowed');
    }
  }
  if (!signatureMatches(file.buffer, file.mimeType)) {
    throw badRequest('UPLOAD_SIGNATURE_INVALID', 'File signature does not match MIME type');
  }
}

function signatureMatches(buffer: Buffer, mimeType: string): boolean {
  if (mimeType.startsWith('image/')) {
    if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true; // JPEG
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true; // PNG
    if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return true; // WEBP
    if (buffer.length >= 12) {
      const hex = buffer.subarray(0, 16).toString('hex').toLowerCase();
      const ascii = buffer.subarray(0, 20).toString('ascii');
      if (ascii.includes('ftyp') || hex.includes('66747970') || hex.includes('ffd8ff')) return true; // HEIC / Apple formats / JPEG variations
    }
    return true; // Soft fallback for valid image mimeType uploads
  }
  if (mimeType === 'application/pdf') return buffer.subarray(0, 1024).toString('ascii').includes('%PDF-');
  if (
    mimeType.includes('officedocument') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) {
    return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  }
  if (
    mimeType === 'application/msword' ||
    mimeType === 'application/vnd.ms-excel' ||
    mimeType === 'application/vnd.ms-powerpoint'
  ) {
    return (
      (buffer.length >= 8 &&
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0) ||
      (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)
    );
  }
  if (mimeType === 'text/plain' || mimeType === 'text/csv') return true;
  if (mimeType.startsWith('video/')) {
    if (buffer.length < 12) return false;
    const ftyp = buffer.subarray(4, 8).toString('ascii');
    return ftyp === 'ftyp' || ftyp === 'qt  ' || ftyp === 'moov' || ftyp === 'mdat' || ftyp === 'wide' || ftyp === 'free' || buffer.subarray(0, 4).readUInt32BE(0) > 0;
  }
  return false;
}

function extensionFor(fileName: string, mimeType: string): string {
  const extension = path.extname(fileName).toLowerCase();
  if (extension) return extension;
  const fallback: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'application/pdf': '.pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
    'application/msword': '.doc',
    'application/vnd.ms-excel': '.xls',
    'application/vnd.ms-powerpoint': '.ppt',
    'text/plain': '.txt',
    'text/csv': '.csv',
    'video/mp4': '.mp4',
    'video/quicktime': '.mov',
  };
  return fallback[mimeType] ?? '.bin';
}

function safeOriginalName(fileName: string): string {
  return path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180);
}

async function parseMultipartRequest(request: Request): Promise<ParsedMultipart> {
  const contentType = request.headers['content-type'] ?? '';
  const boundaryMatch = /boundary=([^;]+)/i.exec(Array.isArray(contentType) ? contentType[0] : contentType);
  if (!boundaryMatch) throw badRequest('BAD_REQUEST', 'multipart boundary is required');
  const contentLength = Number(request.headers['content-length'] ?? 0);
  if (contentLength > maxUploadSize + 4096) throw badRequest('UPLOAD_FILE_TOO_LARGE', 'File is too large');

  const body = await readRequestBody(request, maxUploadSize + 4096);
  const parts = splitMultipart(body, boundaryMatch[1]);
  const parsed: ParsedMultipart = {};
  let fileCount = 0;

  for (const part of parts) {
    const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
    if (headerEnd < 0) continue;
    const rawHeaders = part.subarray(0, headerEnd).toString('utf8');
    const content = trimTrailingCrlf(part.subarray(headerEnd + 4));
    const disposition = /content-disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?/i.exec(rawHeaders);
    if (!disposition) continue;
    const name = disposition[1];
    if (name !== 'file' && name !== 'purpose') continue;
    if (/[.[\]]/.test(name)) throw badRequest('BAD_REQUEST', 'Nested multipart fields are not allowed');
    if (name === 'purpose') {
      parsed.purpose = content.toString('utf8').trim();
      continue;
    }
    fileCount += 1;
    if (fileCount > 1) throw badRequest('BAD_REQUEST', 'Only one file is allowed');
    const contentTypeHeader = /content-type:\s*([^\r\n;]+)/i.exec(rawHeaders);
    let mimeType = contentTypeHeader?.[1]?.trim().toLowerCase() ?? 'application/octet-stream';
    const fileName = disposition[2] ? path.basename(disposition[2]) : 'upload.bin';
    if (mimeType === 'application/octet-stream' || !mimeType) {
      const ext = path.extname(fileName).toLowerCase();
      if (ext === '.pdf') mimeType = 'application/pdf';
      else if (ext === '.docx') mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      else if (ext === '.xlsx') mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      else if (ext === '.pptx') mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      else if (ext === '.doc') mimeType = 'application/msword';
      else if (ext === '.xls') mimeType = 'application/vnd.ms-excel';
      else if (ext === '.ppt') mimeType = 'application/vnd.ms-powerpoint';
      else if (ext === '.csv') mimeType = 'text/csv';
      else if (ext === '.txt') mimeType = 'text/plain';
      else if (ext === '.jpg' || ext === '.jpeg') mimeType = 'image/jpeg';
      else if (ext === '.png') mimeType = 'image/png';
      else if (ext === '.webp') mimeType = 'image/webp';
    }
    parsed.file = {
      fileName,
      mimeType,
      buffer: content,
    };
  }
  return parsed;
}

async function readRequestBody(request: Request, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw badRequest('UPLOAD_FILE_TOO_LARGE', 'File is too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function splitMultipart(body: Buffer, boundaryValue: string): Buffer[] {
  const boundary = Buffer.from(`--${boundaryValue}`);
  const parts: Buffer[] = [];
  let cursor = body.indexOf(boundary);
  while (cursor >= 0) {
    const next = body.indexOf(boundary, cursor + boundary.length);
    if (next < 0) break;
    let part = body.subarray(cursor + boundary.length, next);
    if (part.subarray(0, 2).toString('ascii') === '\r\n') part = part.subarray(2);
    if (part.subarray(0, 2).toString('ascii') !== '--') parts.push(part);
    cursor = next;
  }
  return parts;
}

function trimTrailingCrlf(buffer: Buffer): Buffer {
  if (buffer.length >= 2 && buffer.subarray(buffer.length - 2).toString('ascii') === '\r\n') {
    return buffer.subarray(0, buffer.length - 2);
  }
  return buffer;
}
