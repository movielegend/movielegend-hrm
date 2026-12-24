import { Injectable } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import * as fontkit from '@pdf-lib/fontkit';
import * as fs from 'fs';
import * as path from 'path';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { ContractSignerRole, ContractStatus, NotificationType, Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { badRequest, conflict, forbidden, notFound } from '../../common/utils/error.util';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DepartmentScopeService } from '../phase2-policy/department-scope.service';
import { RealtimeEventsService } from '../realtime/realtime-events.service';
import { ContractStatePolicy } from './contract-state-policy.service';
import { DocumentIntegrityService } from './document-integrity.service';
import { StorageService } from '../storage/storage.service';
import {
  CreateContractTemplateDto,
  CreateEmployeeContractDto,
  RejectContractDto,
  SignContractDto,
  TerminateContractDto,
  UpdateContractTemplateDto,
  UpdateEmployeeContractDto,
  ScanContractDto,
} from './dto/contract.dto';

@Injectable()
export class ContractsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: DepartmentScopeService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeEventsService,
    private readonly policy: ContractStatePolicy,
    private readonly integrity: DocumentIntegrityService,
    private readonly storageService: StorageService,
  ) { }

  async createTemplate(dto: CreateContractTemplateDto, actor: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      let companyId = dto.companyId;
      if (!companyId) {
        const company = await tx.company.findFirst();
        if (!company) throw new Error('No company found');
        companyId = company.id;
      }
      const template = await tx.contractTemplate.create({
        data: { ...dto, companyId, createdById: actor.userId },
      });
      await tx.contractTemplateVersion.create({
        data: {
          contractTemplateId: template.id,
          versionNumber: 1,
          templateFileUrl: dto.templateFileUrl,
          storageKey: dto.storageKey,
          contentHash: this.integrity.sha256(dto.templateFileUrl),
          createdById: actor.userId,
        },
      });
      await tx.auditLog.create({ data: { actorUserId: actor.userId, action: 'CONTRACT_TEMPLATE_CREATED', entityType: 'ContractTemplate', entityId: template.id } });
      return template;
    });
  }

  findTemplates() {
    return this.prisma.contractTemplate.findMany({
      where: { deletedAt: null },
      include: { versions: { orderBy: { versionNumber: 'desc' } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findTemplate(id: string) {
    const template = await this.prisma.contractTemplate.findUnique({
      where: { id },
      include: { versions: { orderBy: { versionNumber: 'desc' } } },
    });
    if (!template || template.deletedAt) throw notFound('CONTRACT_TEMPLATE_NOT_FOUND', 'Contract template not found');
    return template;
  }

  async updateTemplate(id: string, dto: UpdateContractTemplateDto, actor: AuthenticatedUser) {
    const current = await this.findTemplate(id);
    const prevMappingConfig = current.versions[0]?.mappingConfig;
    return this.prisma.$transaction(async (tx) => {
      const nextVersion = current.version + 1;
      const template = await tx.contractTemplate.update({
        where: { id },
        data: {
          name: dto.name,
          contractType: dto.contractType ?? current.contractType,
          description: dto.description,
          templateFileUrl: dto.templateFileUrl ?? current.templateFileUrl,
          storageKey: dto.storageKey,
          version: nextVersion,
        },
      });
      if (dto.templateFileUrl) {
        await tx.contractTemplateVersion.create({
          data: {
            contractTemplateId: id,
            versionNumber: nextVersion,
            templateFileUrl: dto.templateFileUrl,
            storageKey: dto.storageKey,
            contentHash: this.integrity.sha256(dto.templateFileUrl),
            ...(prevMappingConfig !== null && prevMappingConfig !== undefined
              ? { mappingConfig: prevMappingConfig as Prisma.InputJsonValue }
              : {}),
            createdById: actor.userId,
          },
        });
      }
      return template;
    });
  }

  async updateTemplateMapping(id: string, dto: { mappingConfig: any[] }, actor: AuthenticatedUser) {
    this.policy.assertCanUpdate(actor);
    const template = await this.prisma.contractTemplate.findUnique({
      where: { id },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    if (!template) throw notFound('CONTRACT_TEMPLATE_NOT_FOUND', 'Contract template not found');
    const latestVersion = template.versions[0];
    if (!latestVersion) throw notFound('CONTRACT_TEMPLATE_VERSION_NOT_FOUND', 'Contract template version not found');

    await this.prisma.contractTemplateVersion.update({
      where: { id: latestVersion.id },
      data: { mappingConfig: dto.mappingConfig as Prisma.InputJsonValue },
    });

    await this.prisma.auditLog.create({
      data: { actorUserId: actor.userId, action: 'CONTRACT_TEMPLATE_MAPPING_UPDATED', entityType: 'ContractTemplate', entityId: id, metadata: { versionNumber: latestVersion.versionNumber } },
    });

    return { success: true };
  }

  async deleteTemplate(id: string, actor: AuthenticatedUser) {
    this.policy.assertCanUpdate(actor); // Require same permission as updating
    const template = await this.prisma.contractTemplate.findUnique({
      where: { id },
      include: { versions: true, contracts: { take: 1 } },
    });
    if (!template) throw notFound('CONTRACT_TEMPLATE_NOT_FOUND', 'Contract template not found');
    
    const isInUse = template.contracts.length > 0;

    // Collect file keys to delete AFTER transaction succeeds
    const fileKeysToDelete: string[] = [];
    if (!isInUse) {
      for (const version of template.versions) {
        if (version.templateFileUrl) {
          const key = this.storageService.extractKeyFromUrl(version.templateFileUrl);
          if (key) fileKeysToDelete.push(key);
        }
      }
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // Soft delete template
      await tx.contractTemplate.update({
        where: { id },
        data: { deletedAt: new Date() },
      });

      await tx.auditLog.create({
        data: { actorUserId: actor.userId, action: 'CONTRACT_TEMPLATE_DELETED', entityType: 'ContractTemplate', entityId: id },
      });
      return { success: true };
    });

    // Delete files from cloud AFTER transaction commits successfully
    for (const key of fileKeysToDelete) {
      try {
        await this.storageService.delete(key);
      } catch (err) {
        console.warn(`Could not delete file ${key} from storage:`, err);
      }
    }

    return result;
  }

  async createContract(dto: CreateEmployeeContractDto, actor: AuthenticatedUser) {
    const [target, version] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: dto.userId }, include: { profile: { include: { position: true } }, departmentLinks: { where: { leftAt: null }, include: { department: true } } } }),
      this.prisma.contractTemplateVersion.findUnique({ where: { id: dto.contractTemplateVersionId }, include: { contractTemplate: true } }),
    ]);
    if (!target) throw notFound('USER_NOT_FOUND', 'Employee not found');
    if (!version || version.contractTemplateId !== dto.contractTemplateId) throw notFound('CONTRACT_TEMPLATE_VERSION_NOT_FOUND', 'Contract template version not found');
    if (dto.endDate && new Date(dto.endDate) < new Date(dto.startDate)) throw badRequest('INVALID_CONTRACT_DATES', 'Contract end date must be after start date');
    
    // Kế toán lương chỉ có quyền ký hợp đồng, không được giao hoặc tạo hợp đồng cho nhân sự khác
    const isAccountantPayroll = actor.roles?.includes('ACCOUNTANT_PAYROLL') && !actor.roles.some((r) => ['ADMIN', 'SUPER_ADMIN', 'HR', 'HR_MANAGER'].includes(r));
    if (isAccountantPayroll) {
      throw forbidden('FORBIDDEN', 'Kế toán lương chỉ có quyền ký duyệt hợp đồng, không có quyền giao hoặc tạo hợp đồng cho nhân sự khác');
    }

    // Trưởng bộ phận không được giao hoặc tạo hợp đồng, chỉ có quyền xem hợp đồng phòng ban
    const isLeaderOnly =
      (actor.roles?.includes('LEADER') || actor.scopes?.some((s) => s.role === 'LEADER')) &&
      !actor.roles.some((r) => ['ADMIN', 'SUPER_ADMIN', 'HR', 'HR_MANAGER'].includes(r));
    if (isLeaderOnly) {
      throw forbidden('FORBIDDEN', 'Trưởng bộ phận không có quyền giao hoặc tạo hợp đồng, chỉ có quyền xem hợp đồng phòng ban');
    }

    // Scope check: nếu actor bị giới hạn theo miền/phòng ban, nhân viên nhận hợp đồng phải thuộc phạm vi đó
    const visibleDepts = await this.scope.getVisibleDepartmentIds(actor);
    if (visibleDepts !== null) {
      const targetInScope = target.departmentLinks.some((dl) => visibleDepts.includes(dl.departmentId));
      if (!targetInScope) {
        throw forbidden('FORBIDDEN_REGION_SCOPE', 'Bạn không có quyền giao hợp đồng cho nhân sự ngoài miền/phòng ban phụ trách');
      }
    }

    // Validate required fields trước khi tạo
    const mappingConfig = (version.mappingConfig as any[]) || [];
    const requiredFields = mappingConfig.filter((f: any) => f.requiredBeforeSend === true);
    if (requiredFields.length > 0) {
      const filledFields = dto.filledFields || {};
      const missingFields = requiredFields.filter((f: any) => {
        const val = filledFields[f.id];
        if (val !== undefined && val !== null && String(val).trim() !== '') return false;
        const autoVal = this.resolveAutoFilledValue(f, { user: target }, target.profile?.fullName || '');
        if (autoVal !== null && autoVal !== undefined && String(autoVal).trim() !== '') return false;
        return true;
      });
      if (missingFields.length > 0) {
        throw badRequest(
          'REQUIRED_FIELDS_MISSING',
          `Vui lòng điền đầy đủ các trường bắt buộc: ${missingFields.map((f: any) => f.label || f.id).join(', ')}`
        );
      }
    }

    const payload = await this.prisma.$transaction(async (tx) => {
      const contractCode = await this.prisma.nextSequenceCode(tx, 'contract_code_seq', 'CTR');
      const contract = await tx.employeeContract.create({
        data: {
          contractCode,
          status: ContractStatus.WAITING_EMPLOYEE_SIGNATURE,
          userId: dto.userId,
          contractTemplateId: dto.contractTemplateId,
          contractTemplateVersionId: dto.contractTemplateVersionId,
          contractType: dto.contractType,
          title: dto.title,
          startDate: new Date(dto.startDate),
          endDate: dto.endDate ? new Date(dto.endDate) : undefined,
          draftFileUrl: dto.draftFileUrl,
          filledFields: dto.filledFields || undefined,
          createdById: actor.userId,
          approvedById: actor.userId,
          approvedAt: new Date(),
          positionSnapshot: target.profile?.position ? { id: target.profile.position.id, name: target.profile.position.name } : undefined,
          departmentSnapshot: target.departmentLinks.map((link) => ({ id: link.departmentId, name: link.department.name, isPrimary: link.isPrimary })),
        },
        include: this.include(),
      });
      await tx.auditLog.create({ data: { actorUserId: actor.userId, action: 'CONTRACT_CREATED', entityType: 'EmployeeContract', entityId: contract.id, metadata: { contractCode } } });
      const notification = await this.notifications.createForUsers(tx, [contract.userId], {
        type: NotificationType.CONTRACT_SIGNATURE_REQUIRED,
        title: 'Yêu cầu ký hợp đồng',
        body: `Bạn có một hợp đồng mới cần ký: ${contract.title}`,
        metadata: { contractId: contract.id, status: contract.status },
      });
      return { contract, notification };
    });

    // Tự động tạo draft PDF nếu frontend chưa gửi kèm để hiển thị đầy đủ thông tin khi giao cho nhân viên
    if (!payload.contract.draftFileUrl) {
      try {
        const generatedDraftUrl = await this.generateSignedPdf(
          payload.contract.id,
          '',
          target.profile?.fullName || 'Employee',
          dto.filledFields || {},
          ContractSignerRole.COMPANY
        );
        if (generatedDraftUrl) {
          await this.prisma.employeeContract.update({
            where: { id: payload.contract.id },
            data: { draftFileUrl: generatedDraftUrl }
          });
          payload.contract.draftFileUrl = generatedDraftUrl;
        }
      } catch (err) {
        console.error('Error generating initial draft PDF:', err);
      }
    }

    this.notifications.emitCreated(payload.notification);
    this.realtime.emitToUser(dto.userId, 'contract:signature-required', { id: payload.contract.id, status: payload.contract.status });
    return payload.contract;
  }

  async findAll(actor: AuthenticatedUser, departmentId?: string) {
    const visibleDepts = await this.scope.getVisibleDepartmentIds(actor);
    const canReadDept = this.has(actor, 'contract.read_department') || this.has(actor, 'contract.read_all');

    if (visibleDepts === null) {
      // Global Admin
      let userFilter: any = undefined;
      if (departmentId) {
        const members = await this.prisma.departmentMember.findMany({ where: { departmentId, leftAt: null } });
        userFilter = { in: members.map(m => m.userId) };
      }
      return this.prisma.employeeContract.findMany({
        where: userFilter ? { userId: userFilter } : undefined,
        include: this.include(),
        orderBy: { createdAt: 'desc' }
      });
    }

    if (visibleDepts.length > 0 && canReadDept) {
      // Regional Admin or Department Leader
      const deptIds = departmentId && visibleDepts.includes(departmentId) ? [departmentId] : visibleDepts;
      const members = await this.prisma.departmentMember.findMany({ where: { departmentId: { in: deptIds }, leftAt: null } });
      const userIds = members.map(m => m.userId);
      const isLeaderOnly = !this.scope.isGlobalAdmin(actor) && !actor.roles.includes('ADMIN') && !actor.roles.includes('HR');

      return this.prisma.employeeContract.findMany({
        where: {
          userId: { in: userIds.length > 0 ? userIds : ['00000000-0000-0000-0000-000000000000'] },
          ...(isLeaderOnly ? {
            status: {
              in: [
                ContractStatus.ACTIVE,
                ContractStatus.COMPLETED,
                ContractStatus.EMPLOYEE_SIGNED,
                ContractStatus.WAITING_COMPANY_SIGNATURE,
                ContractStatus.WAITING_EMPLOYEE_SIGNATURE,
                ContractStatus.EXPIRED,
                ContractStatus.TERMINATED,
              ],
            },
          } : {}),
        },
        include: this.include(),
        orderBy: { createdAt: 'desc' }
      });
    }

    return this.findMine(actor);
  }

  findMine(actor: AuthenticatedUser) {
    return this.prisma.employeeContract.findMany({ where: { userId: actor.userId }, include: this.include(), orderBy: { createdAt: 'desc' } });
  }

  async findOne(id: string, actor: AuthenticatedUser) {
    const contract = await this.prisma.employeeContract.findUnique({ where: { id }, include: this.include() });
    if (!contract) throw notFound('EMPLOYEE_CONTRACT_NOT_FOUND', 'Contract not found');
    await this.assertCanReadContract(contract.userId, actor);
    return contract;
  }

  async updateContract(id: string, dto: UpdateEmployeeContractDto, actor: AuthenticatedUser) {
    const contract = await this.prisma.employeeContract.findUnique({ where: { id } });
    if (!contract) throw notFound('EMPLOYEE_CONTRACT_NOT_FOUND', 'Contract not found');
    if (contract.status !== ContractStatus.DRAFT) throw badRequest('CONTRACT_NOT_EDITABLE', 'Only draft contract can be edited');
    await this.assertCanManageContract(contract.userId, actor);
    return this.prisma.employeeContract.update({
      where: { id },
      data: {
        title: dto.title,
        startDate: dto.startDate ? new Date(dto.startDate) : undefined,
        endDate: dto.endDate ? new Date(dto.endDate) : undefined,
        draftFileUrl: dto.draftFileUrl,
      },
      include: this.include(),
    });
  }

  async scanContract(dto: ScanContractDto, actor: AuthenticatedUser) {
    const isLeaderOnly =
      (actor.roles?.includes('LEADER') || actor.scopes?.some((s) => s.role === 'LEADER')) &&
      !actor.roles.some((r) => ['ADMIN', 'SUPER_ADMIN', 'HR', 'HR_MANAGER'].includes(r));
    if (isLeaderOnly) {
      throw forbidden('FORBIDDEN', 'Trưởng bộ phận không có quyền tạo hoặc quét hợp đồng');
    }

    try {
      const ai = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
      const model = ai.getGenerativeModel({ model: 'gemini-2.5-flash' });
      const prompt = `Bạn là một chuyên gia OCR và pháp lý nhân sự. 
Hãy đọc hình ảnh hợp đồng được đính kèm, bóc tách các thông tin sau và trả về ĐÚNG định dạng JSON (không markdown, không giải thích):
{
  "contractCode": "mã hợp đồng",
  "title": "tên hợp đồng",
  "startDate": "YYYY-MM-DD",
  "endDate": "YYYY-MM-DD",
  "contractType": "PROBATION | FIXED_TERM | INDEFINITE_TERM | SERVICE | CONFIDENTIALITY | COMMITMENT | OTHER"
}`;

      const result = await model.generateContent([
        prompt,
        { inlineData: { data: dto.imageUrl.split(',')[1], mimeType: 'image/jpeg' } }
      ]);

      const text = result.response.text();
      if (!text) {
        throw new Error('No content generated');
      }

      const jsonStr = text.replace(/```json/g, '').replace(/```/g, '').trim();
      return JSON.parse(jsonStr);
    } catch (error) {
      console.error('OCR Error:', error);
      throw badRequest('OCR_FAILED', 'Không thể bóc tách dữ liệu từ ảnh');
    }
  }

  submitApproval(id: string, actor: AuthenticatedUser) {
    return this.transition(id, actor, ContractStatus.DRAFT, ContractStatus.PENDING_INTERNAL_APPROVAL, 'CONTRACT_SUBMITTED', NotificationType.CONTRACT_APPROVAL_REQUIRED);
  }

  approve(id: string, actor: AuthenticatedUser) {
    return this.transition(id, actor, ContractStatus.PENDING_INTERNAL_APPROVAL, ContractStatus.APPROVED, 'CONTRACT_APPROVED', NotificationType.CONTRACT_APPROVED, {
      approvedById: actor.userId,
      approvedAt: new Date(),
    });
  }

  reject(id: string, actor: AuthenticatedUser, dto: RejectContractDto) {
    return this.transition(id, actor, ContractStatus.PENDING_INTERNAL_APPROVAL, ContractStatus.CANCELLED, 'CONTRACT_REJECTED', NotificationType.CONTRACT_APPROVED, {
      terminationReason: dto.reason,
    });
  }

  requestEmployeeSignature(id: string, actor: AuthenticatedUser) {
    return this.transition(id, actor, ContractStatus.APPROVED, ContractStatus.WAITING_EMPLOYEE_SIGNATURE, 'CONTRACT_SIGNATURE_REQUESTED', NotificationType.CONTRACT_SIGNATURE_REQUIRED);
  }

  async signEmployee(id: string, dto: SignContractDto, actor: AuthenticatedUser) {
    const contract = await this.prisma.employeeContract.findUnique({ where: { id } });
    if (!contract) throw notFound('EMPLOYEE_CONTRACT_NOT_FOUND', 'Contract not found');
    const isAdmin = actor.roles?.includes('ADMIN') || actor.roles?.includes('HR');
    if (contract.userId !== actor.userId && !isAdmin) {
      throw forbidden('CONTRACT_EMPLOYEE_SIGNATURE_DENIED', 'Employee can only sign own contract');
    }

    let finalSignedFileUrl = dto.signedFileUrl;
    if (!finalSignedFileUrl && dto.signatureImageUrl) {
      const generatedUrl = await this.generateSignedPdf(id, dto.signatureImageUrl, (actor as any).profile?.fullName || 'Employee', dto.filledFields || {});
      if (generatedUrl) finalSignedFileUrl = generatedUrl;
    }

    const allowedStatuses: ContractStatus[] = [
      ContractStatus.WAITING_EMPLOYEE_SIGNATURE,
      ContractStatus.APPROVED,
      ContractStatus.DRAFT,
      ContractStatus.PENDING_INTERNAL_APPROVAL,
    ];

    if (!allowedStatuses.includes(contract.status as ContractStatus)) {
      throw badRequest('CONTRACT_SIGN_WRONG_STATE', 'Contract is not ready for this signature');
    }
    return this.sign(id, { ...dto, signedFileUrl: finalSignedFileUrl }, actor, ContractSignerRole.EMPLOYEE, contract.status as ContractStatus, ContractStatus.WAITING_COMPANY_SIGNATURE, 'CONTRACT_EMPLOYEE_SIGNED');
  }

  employeeReject(id: string, actor: AuthenticatedUser, dto: RejectContractDto) {
    return this.transition(id, actor, ContractStatus.WAITING_EMPLOYEE_SIGNATURE, ContractStatus.REJECTED, 'CONTRACT_REJECTED', NotificationType.SYSTEM, {
      rejectReason: dto.reason,
    });
  }

  async signCompany(id: string, dto: SignContractDto, actor: AuthenticatedUser) {
    let finalSignedFileUrl = dto.signedFileUrl;
    if (!finalSignedFileUrl && dto.signatureImageUrl) {
      const generatedUrl = await this.generateSignedPdf(id, dto.signatureImageUrl, (actor as any).profile?.fullName || 'Company', dto.filledFields || {}, ContractSignerRole.COMPANY);
      if (generatedUrl) finalSignedFileUrl = generatedUrl;
    }
    return this.sign(id, { ...dto, signedFileUrl: finalSignedFileUrl }, actor, ContractSignerRole.COMPANY, ContractStatus.WAITING_COMPANY_SIGNATURE, ContractStatus.ACTIVE, 'CONTRACT_COMPANY_SIGNED');
  }

  activate(id: string, actor: AuthenticatedUser) {
    return this.transition(id, actor, ContractStatus.COMPLETED, ContractStatus.ACTIVE, 'CONTRACT_ACTIVATED', NotificationType.CONTRACT_SIGNED, { effectiveAt: new Date() });
  }

  terminate(id: string, actor: AuthenticatedUser, dto: TerminateContractDto) {
    return this.transition(id, actor, ContractStatus.ACTIVE, ContractStatus.TERMINATED, 'CONTRACT_TERMINATED', NotificationType.CONTRACT_TERMINATED, {
      terminatedAt: new Date(),
      terminationReason: dto.reason,
    });
  }

  expiry(days = 30) {
    const now = new Date();
    const until = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
    return this.prisma.employeeContract.findMany({
      where: { status: ContractStatus.ACTIVE, endDate: { gte: now, lte: until } },
      include: this.include(),
      orderBy: { endDate: 'asc' },
    });
  }

  async acknowledgeContract(id: string, dto: { isAgreed: boolean; note?: string }, ipAddress: string, actor: AuthenticatedUser) {
    const contract = await this.prisma.employeeContract.findUnique({
      where: { id },
    });
    if (!contract) throw notFound('EMPLOYEE_CONTRACT_NOT_FOUND', 'Khong tim thay hop dong');

    if (contract.userId !== actor.userId) {
      throw forbidden('CONTRACT_ACKNOWLEDGE_FORBIDDEN', 'Ban chi duoc xac nhan hop dong cua chinh minh');
    }

    if (contract.employeeAcknowledgementStatus !== 'PENDING') {
      throw badRequest('CONTRACT_ALREADY_ACKNOWLEDGED', 'Hop dong nay da duoc xac nhan');
    }

    const payload = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.employeeContract.update({
        where: { id },
        data: {
          employeeAcknowledgementStatus: dto.isAgreed ? 'AGREED' : 'DISAGREED',
          employeeAcknowledgedAt: new Date(),
          employeeAcknowledgementNote: dto.note,
          employeeAcknowledgedByIp: ipAddress,
        },
        include: this.include(),
      });
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: dto.isAgreed ? 'CONTRACT_AGREED' : 'CONTRACT_DISAGREED',
          entityType: 'EmployeeContract',
          entityId: id,
          metadata: { ipAddress, note: dto.note },
        },
      });
      const creatorNotif = contract.createdById ? await this.notifications.createForUsers(tx as any, [contract.createdById], {
        type: 'SYSTEM' as NotificationType,
        title: 'Phản hồi hợp đồng',
        body: `Nhân viên đã ${dto.isAgreed ? 'đồng ý' : 'từ chối'} hợp đồng ${contract.title}`,
        metadata: { contractId: id },
      }) : null;

      return { updated, creatorNotif };
    });

    if (payload.creatorNotif) this.notifications.emitCreated(payload.creatorNotif);
    this.realtime.emitToUser(contract.userId, 'contract:acknowledged', { id, status: payload.updated.employeeAcknowledgementStatus });
    return payload.updated;
  }

  private async transition(id: string, actor: AuthenticatedUser, from: ContractStatus, to: ContractStatus, auditAction: string, notificationType: NotificationType, extra: Record<string, unknown> = {}) {
    this.policy.assertTransition(from, to);
    const current = await this.prisma.employeeContract.findUnique({ where: { id } });
    if (!current) throw notFound('EMPLOYEE_CONTRACT_NOT_FOUND', 'Contract not found');
    await this.assertCanManageContract(current.userId, actor);
    const payload = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.employeeContract.updateMany({ where: { id, status: from }, data: { status: to, ...extra } });
      if (changed.count !== 1) throw conflict('CONTRACT_STATE_CONFLICT', 'Contract state already changed');
      const contract = await tx.employeeContract.findUniqueOrThrow({ where: { id }, include: this.include() });
      await tx.auditLog.create({ data: { actorUserId: actor.userId, action: auditAction, entityType: 'EmployeeContract', entityId: id, metadata: { from, to } } });
      const notification = await this.notifications.createForUsers(tx, [contract.userId], {
        type: notificationType,
        title: 'Contract updated',
        body: contract.title,
        metadata: { contractId: id, status: to },
      });
      return { contract, notification };
    });
    this.notifications.emitCreated(payload.notification);
    this.realtime.emitToUser(payload.contract.userId, to === ContractStatus.WAITING_EMPLOYEE_SIGNATURE ? 'contract:signature-required' : 'contract:updated', {
      id,
      status: to,
    });
    return payload.contract;
  }

  async generateSignedPdf(contractId: string, base64Signature: string, userFullName: string, dtoFilledFields: Record<string, any> = {}, role: ContractSignerRole = ContractSignerRole.EMPLOYEE) {
    const contract = await this.prisma.employeeContract.findUnique({
      where: { id: contractId },
      include: {
        contractTemplateVersion: true,
        user: { include: { profile: true, departmentLinks: { include: { department: true } } } },
        signatures: true,
      }
    });

    if (!contract || !contract.contractTemplateVersion) return null;

    // Luôn nạp từ phôi PDF gốc để tránh vẽ chồng chữ lên draftFileUrl/signedFileUrl khi ký nhiều bước
    const rawUrl = contract.contractTemplateVersion.templateFileUrl || '';
    const storageKey = contract.contractTemplateVersion.storageKey || '';

    let existingPdfBytes: Buffer | null = null;
    
    const candidates = [
      this.storageService.extractKeyFromUrl(rawUrl),
      rawUrl ? decodeURIComponent(rawUrl).replace(/^\/uploads\//, '') : null,
      storageKey,
      storageKey ? `uploads/${storageKey.split(/[\/\\]/).pop()}` : null
    ].filter(Boolean) as string[];

    // Thử đọc từ StorageService (S3 hoặc Local)
    for (const key of candidates) {
      try {
        if (await this.storageService.exists(key)) {
          existingPdfBytes = await this.storageService.read(key);
          break;
        }
      } catch (err) {
        // Bỏ qua lỗi và thử key tiếp theo
      }
    }

    // Fallback: Đọc trực tiếp từ Local FS (Để tương thích ngược với các file đã lưu cũ)
    if (!existingPdfBytes) {
      const candidatePaths = [];
      for (const key of candidates) {
        candidatePaths.push(path.join(process.cwd(), 'storage', key));
        candidatePaths.push(path.join(process.cwd(), 'storage', 'uploads', key));
        if (rawUrl) {
           const fileStr = rawUrl.split(/[\/\\]/).pop();
           if (fileStr) {
               candidatePaths.push(path.join(process.cwd(), 'storage', 'uploads', decodeURIComponent(fileStr)));
           }
        }
      }

      for (const p of candidatePaths) {
        if (fs.existsSync(p)) {
          existingPdfBytes = fs.readFileSync(p);
          break;
        }
      }
    }

    if (!existingPdfBytes) {
      console.error('Error generating PDF: Could not find template file for contract', contractId);
      return null;
    }
    try {
      const pdfDoc = await PDFDocument.load(existingPdfBytes);
      pdfDoc.registerFontkit(fontkit);

      let customFont: any = null;
      try {
        const fontCandidates = [
          path.join(__dirname, '..', '..', 'assets', 'fonts', 'times.ttf'),
          path.join(process.cwd(), 'src', 'assets', 'fonts', 'times.ttf'),
          path.join(process.cwd(), 'movielegend-hrm-backend', 'src', 'assets', 'fonts', 'times.ttf'),
          path.join(process.cwd(), 'dist', 'assets', 'fonts', 'times.ttf'),
          path.join(__dirname, '..', '..', 'assets', 'fonts', 'arial.ttf'),
          path.join(process.cwd(), 'src', 'assets', 'fonts', 'arial.ttf'),
          path.join(process.cwd(), 'movielegend-hrm-backend', 'src', 'assets', 'fonts', 'arial.ttf'),
          path.join(process.cwd(), 'dist', 'assets', 'fonts', 'arial.ttf'),
        ];
        const fontPath = fontCandidates.find((p) => fs.existsSync(p));
        if (fontPath) {
          const fontBytes = fs.readFileSync(fontPath);
          customFont = await pdfDoc.embedFont(fontBytes);
        } else {
          console.warn('Could not find times.ttf/arial.ttf at candidate paths:', fontCandidates);
        }
      } catch (fontErr) {
        console.error('Could not load custom font, falling back to default:', fontErr);
      }

      const mappingConfig = (contract.contractTemplateVersion as any).mappingConfig as any;
      const filledFields = { ...(contract.filledFields as any || {}), ...dtoFilledFields };

      if (Array.isArray(mappingConfig)) {
        for (const field of mappingConfig) {
          const page = pdfDoc.getPages()[field.page - 1];
          if (!page) continue;

          const { width: pageWidth, height: pageHeight } = page.getSize();
          // TemplateMappingModal renders Page with width={595}
          const renderedWidth = 595;
          const scale = pageWidth / renderedWidth;

          const actualX = (field.x || 0) * scale;
          const actualW = (field.width || 150) * scale;
          const actualH = (field.height || 30) * scale;

          // Trong PDF, gốc (0,0) nằm ở góc dưới bên trái (Bottom-Left),
          // còn trên giao diện web gốc (0,0) nằm ở góc trên bên trái (Top-Left).
          // Tọa độ đỉnh (Top) của khung trong PDF:
          const boxTopY = pageHeight - ((field.y || 0) * scale);
          // Tọa độ đáy (Bottom) của khung trong PDF:
          const boxBottomY = pageHeight - (((field.y || 0) + (field.height || 30)) * scale);

          if (field.type === 'text' || field.type === 'date' || !field.type) {
            let textValue = filledFields[field.id];

            if (!textValue) {
              textValue = this.resolveAutoFilledValue(field, contract, userFullName);
            }

            if (field.type === 'date' || this.isDateField(field)) {
              textValue = formatDateToDDMMYYYY(textValue);
            }

            if (textValue !== undefined && textValue !== null && String(textValue).trim() !== '') {
              const strVal = String(textValue);
              const fontSize = (field.fontSize || 11) * scale;
              const lineHeight = Math.round(fontSize * 1.35);
              const isMultiLine = strVal.includes('\n') || (actualH > fontSize * 2.2);
              const removeAccents = (str: string) => str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

              if (!isMultiLine) {
                const cleanText = strVal.replace(/[\r\n]+/g, ' ').trim();
                // Căn giữa văn bản theo chiều dọc của ô (baseline font nằm dưới tâm khoảng fontSize * 0.35)
                const textY = (boxTopY + boxBottomY) / 2 - (fontSize * 0.35);
                const textX = actualX + (4 * scale);
                if (customFont) {
                  page.drawText(cleanText, { x: textX, y: textY, size: fontSize, font: customFont });
                } else {
                  page.drawText(removeAccents(cleanText), { x: textX, y: textY, size: fontSize });
                }
              } else {
                // Hỗ trợ vẽ văn bản nhiều dòng, điều khoản, gạch đầu dòng và tự xuống hàng trong khung
                const maxWidth = actualW > (20 * scale) ? (actualW - (8 * scale)) : (pageWidth - actualX - 20);
                const paragraphs = strVal.split(/\r?\n/);
                const linesToDraw: string[] = [];

                for (const para of paragraphs) {
                  if (!para.trim()) {
                    linesToDraw.push('');
                    continue;
                  }
                  const words = para.split(' ');
                  let currentLine = '';

                  for (const word of words) {
                    const testLine = currentLine ? `${currentLine} ${word}` : word;
                    let textWidth = 0;
                    if (customFont && typeof customFont.widthOfTextAtSize === 'function') {
                      try {
                        textWidth = customFont.widthOfTextAtSize(testLine, fontSize);
                      } catch {
                        textWidth = testLine.length * (fontSize * 0.55);
                      }
                    } else {
                      textWidth = testLine.length * (fontSize * 0.55);
                    }

                    if (textWidth <= maxWidth || !currentLine) {
                      currentLine = testLine;
                    } else {
                      linesToDraw.push(currentLine);
                      currentLine = word;
                    }
                  }
                  if (currentLine) {
                    linesToDraw.push(currentLine);
                  }
                }

                // Với nhiều dòng, dòng đầu tiên bắt đầu từ đỉnh khung chảy dần xuống dưới
                let lineY = boxTopY - fontSize - (4 * scale);

                for (const line of linesToDraw) {
                  if (actualH > (25 * scale) && lineY < boxBottomY) {
                    break; // Dừng vẽ nếu vượt quá cạnh dưới của khung
                  }
                  if (line.trim() !== '') {
                    if (customFont) {
                      page.drawText(line, { x: actualX + (4 * scale), y: lineY, size: fontSize, font: customFont });
                    } else {
                      page.drawText(removeAccents(line), { x: actualX + (4 * scale), y: lineY, size: fontSize });
                    }
                  }
                  lineY -= lineHeight;
                }
              }
            }
          } else if (field.type === 'checkbox') {
            const isChecked = filledFields[field.id] === true || filledFields[field.id] === 'true';
            if (isChecked) {
              const checkSize = Math.round(12 * scale);
              const checkY = (boxTopY + boxBottomY) / 2 - (checkSize * 0.35);
              const checkX = actualX + (4 * scale);
              if (customFont) {
                page.drawText('✓', { x: checkX, y: checkY, size: checkSize, font: customFont });
              } else {
                page.drawText('V', { x: checkX, y: checkY, size: checkSize });
              }
            }
          } else if (field.type === 'signature') {
            try {
              let sigBase64: string | null = null;
              if (!field.role || field.role === role) {
                sigBase64 = base64Signature;
              } else {
                const existingVal = filledFields[field.id] || filledFields[field.label];
                if (typeof existingVal === 'string' && existingVal.startsWith('data:image/')) {
                  sigBase64 = existingVal;
                } else {
                  const matchingSig = (contract as any).signatures?.find((s: any) => s.signerRole === field.role);
                  if (matchingSig?.signatureImageUrl && matchingSig.signatureImageUrl.startsWith('data:image/')) {
                    sigBase64 = matchingSig.signatureImageUrl;
                  }
                }
              }

              if (sigBase64) {
                const base64Data = sigBase64.replace(/^data:image\/(png|jpeg|jpg);base64,/, '');
                const signatureImage = await pdfDoc.embedPng(Buffer.from(base64Data, 'base64'));
                // Trong pdf-lib, drawImage nhận tọa độ góc dưới bên trái (bottom-left)
                page.drawImage(signatureImage, {
                  x: actualX,
                  y: boxBottomY,
                  width: actualW,
                  height: actualH,
                });
              }
            } catch (e) {
              console.error('Error embedding signature:', e);
            }
          }
        }
      }

      const pdfBytes = await pdfDoc.save();
      const isDraft = !base64Signature && (!contract.signatures || contract.signatures.length === 0);
      const fileName = isDraft ? `draft_${contractId}.pdf` : `signed_${contractId}.pdf`;
      
      const uploadResult = await this.storageService.upload({
        buffer: Buffer.from(pdfBytes),
        fileName,
        mimeType: 'application/pdf',
        storageKey: `contracts/${fileName}`,
      });
      
      return uploadResult.fileUrl;
    } catch (error) {
      console.error('Error generating PDF:', error);
      return null;
    }
  }

  private async sign(id: string, dto: SignContractDto, actor: AuthenticatedUser, signerRole: ContractSignerRole, expected: ContractStatus, next: ContractStatus, auditAction: string) {
    this.policy.assertTransition(expected, next);
    const payload = await this.prisma.$transaction(async (tx) => {
      const contract = await tx.employeeContract.findUnique({ where: { id } });
      if (!contract) throw notFound('EMPLOYEE_CONTRACT_NOT_FOUND', 'Contract not found');
      if (contract.status !== expected) throw badRequest('CONTRACT_SIGN_WRONG_STATE', 'Contract is not ready for this signature');
      if (signerRole === ContractSignerRole.COMPANY) this.policy.assertTransition(ContractStatus.EMPLOYEE_SIGNED, ContractStatus.WAITING_COMPANY_SIGNATURE);
      if (signerRole === ContractSignerRole.COMPANY && contract.status !== ContractStatus.WAITING_COMPANY_SIGNATURE) throw badRequest('CONTRACT_SIGN_WRONG_STATE', 'Contract is not ready for company signature');
      const signatureDataHash = dto.signatureData ? this.integrity.sha256(dto.signatureData) : undefined;
      const signedFileUrl = dto.signedFileUrl ?? contract.signedFileUrl ?? contract.draftFileUrl ?? contract.contractCode;
      const signedDocumentHash = this.integrity.hashDocumentReference(signedFileUrl, signatureDataHash);
      await tx.contractSignature.create({
        data: {
          contractId: id,
          signerUserId: actor.userId,
          signerRole,
          signatureType: dto.signatureType,
          signatureImageUrl: dto.signatureImageUrl || dto.signatureData,
          signatureDataHash,
          signedDocumentHash,
          ipAddress: dto.ipAddress,
          deviceInfo: dto.deviceInfo,
        },
      });
      const mergedFilledFields = dto.filledFields
        ? { ...(contract.filledFields as Record<string, any> || {}), ...dto.filledFields }
        : contract.filledFields;

      const changed = await tx.employeeContract.updateMany({
        where: { id, status: expected },
        data:
          signerRole === ContractSignerRole.EMPLOYEE
            ? { status: next, employeeSignedAt: new Date(), signedFileUrl, filledFields: mergedFilledFields ?? Prisma.DbNull }
            : { status: next, companySignedAt: new Date(), signedFileUrl, filledFields: mergedFilledFields ?? Prisma.DbNull },
      });
      if (changed.count !== 1) throw conflict('CONTRACT_STATE_CONFLICT', 'Contract state already changed');
      const updated = await tx.employeeContract.findUniqueOrThrow({ where: { id }, include: this.include() });
      await tx.auditLog.create({ data: { actorUserId: actor.userId, action: auditAction, entityType: 'EmployeeContract', entityId: id, metadata: { signerRole, signedDocumentHash } } });
      const notification = await this.notifications.createForUsers(tx, [updated.userId], {
        type: NotificationType.CONTRACT_SIGNED,
        title: 'Contract signed',
        body: updated.title,
        metadata: { contractId: id, signerRole },
      });

      let creatorNotif = null;
      if (signerRole === ContractSignerRole.EMPLOYEE && updated.createdById && updated.createdById !== actor.userId) {
        creatorNotif = await this.notifications.createForUsers(tx, [updated.createdById], {
          type: 'SYSTEM' as NotificationType,
          title: 'Hợp đồng đã được ký',
          body: `Nhân viên đã ký hợp đồng: ${updated.title}`,
          metadata: { contractId: id },
        });
      }

      return { updated, notification, creatorNotif };
    });
    this.notifications.emitCreated(payload.notification);
    if (payload.creatorNotif) this.notifications.emitCreated(payload.creatorNotif);
    this.realtime.emitToUser(payload.updated.userId, 'contract:updated', { id, status: payload.updated.status });
    return payload.updated;
  }

  async deleteContract(id: string, actor: AuthenticatedUser) {
    const contract = await this.prisma.employeeContract.findUnique({ where: { id } });
    if (!contract) throw notFound('EMPLOYEE_CONTRACT_NOT_FOUND', 'Contract not found');
    await this.assertCanManageContract(contract.userId, actor);

    const isAdmin = actor.roles?.includes('ADMIN') || this.has(actor, 'contract.terminate') || this.has(actor, 'contract.approve');
    if (!isAdmin) {
      if (contract.status !== ContractStatus.WAITING_EMPLOYEE_SIGNATURE && contract.status !== ContractStatus.DRAFT) {
        throw badRequest('CONTRACT_DELETE_FORBIDDEN', 'Chỉ được xóa hợp đồng nháp hoặc hợp đồng đang chờ ký');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.contractSignature.deleteMany({ where: { contractId: id } });
      await tx.employeeContract.delete({ where: { id } });
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'CONTRACT_DELETED',
          entityType: 'EmployeeContract',
          entityId: id,
          metadata: { contractCode: contract.contractCode, title: contract.title },
        },
      });
    });

    // Delete files from cloud storage
    const filesToDelete = [contract.signedFileUrl, contract.draftFileUrl].filter(Boolean);
    for (const url of filesToDelete) {
      if (url) {
        const key = this.storageService.extractKeyFromUrl(url);
        if (key) {
          try {
            await this.storageService.delete(key);
          } catch (err) {
            console.warn(`Could not delete file ${key} from storage:`, err);
          }
        }
      }
    }

    return { success: true };
  }

  private async assertCanReadContract(userId: string, actor: AuthenticatedUser) {
    if (userId === actor.userId) return;
    if (this.scope.isGlobalAdmin(actor)) return;
    if (this.has(actor, 'contract.read_all')) return;

    const isLeader =
      actor.roles?.includes('LEADER') ||
      actor.scopes?.some((s) => s.role === 'LEADER') ||
      this.has(actor, 'contract.read_department');

    const visibleDepts = await this.scope.getVisibleDepartmentIds(actor);

    // If visibleDepts is null (e.g. Global Accountant or unrestricted)
    if (visibleDepts === null) {
      if (this.scope.isAccountant(actor) || isLeader) return;
    }

    // Check if the employee belongs to any visible department of the actor
    if (visibleDepts && visibleDepts.length > 0) {
      const member = await this.prisma.departmentMember.findFirst({
        where: { userId, departmentId: { in: visibleDepts }, leftAt: null },
      });
      if (member) return;
    }

    // Direct database check: Is actor the leader of any active department where the employee is a member?
    const ledDeptWithMember = await this.prisma.department.findFirst({
      where: {
        leaderUserId: actor.userId,
        deletedAt: null,
        members: {
          some: {
            userId,
            leftAt: null,
          },
        },
      },
    });
    if (ledDeptWithMember) return;

    if (this.has(actor, 'contract.read_department')) {
      try {
        const departmentId = await this.scope.getPrimaryDepartmentId(userId);
        await this.scope.assertDepartmentAccessAsync(actor, departmentId);
        return;
      } catch {
        // Fallthrough to forbidden
      }
    }
    throw forbidden('EMPLOYEE_CONTRACT_IDOR_DENIED', 'Cannot read this contract');
  }

  private async assertCanManageContract(userId: string, actor: AuthenticatedUser) {
    if (this.scope.isGlobalAdmin(actor)) return;

    const visibleDepts = await this.scope.getVisibleDepartmentIds(actor);
    if (visibleDepts === null) {
      if (this.has(actor, 'contract.read_all') || this.has(actor, 'contract.approve') || this.has(actor, 'contract.terminate')) return;
    } else {
      const member = await this.prisma.departmentMember.findFirst({
        where: { userId, departmentId: { in: visibleDepts }, leftAt: null },
      });
      if (member && (this.has(actor, 'contract.read_all') || this.has(actor, 'contract.approve') || this.has(actor, 'contract.terminate'))) return;
      if (!member) {
        throw forbidden('CONTRACT_MANAGE_FORBIDDEN', 'Cannot manage contract of employee outside your region/department');
      }
    }

    if (this.has(actor, 'contract.read_department')) {
      const departmentId = await this.scope.getPrimaryDepartmentId(userId);
      await this.scope.assertDepartmentAccessAsync(actor, departmentId);
      return;
    }
    throw forbidden('CONTRACT_MANAGE_FORBIDDEN', 'Cannot manage this contract');
  }

  private async departmentUserIds(actor: AuthenticatedUser, departmentId?: string) {
    if (departmentId) this.scope.assertDepartmentAccess(actor, departmentId);
    const visible = departmentId ? [departmentId] : this.scope.visibleDepartmentIds(actor);
    const members = await this.prisma.departmentMember.findMany({ where: { departmentId: visible ? { in: visible } : undefined, leftAt: null }, select: { userId: true } });
    return members.map((member) => member.userId);
  }

  private include() {
    return {
      user: {
        include: {
          profile: true,
          departmentLinks: {
            where: { leftAt: null },
            include: { department: true },
          },
        },
      },
      contractTemplate: true,
      contractTemplateVersion: true,
      signatures: true,
    } as const;
  }

  private has(actor: AuthenticatedUser, permission: string) {
    return actor.permissions.includes(permission);
  }

  private resolveAutoFilledValue(field: any, contract: any, userFullName: string): string | undefined {
    const profile = contract.user?.profile;
    const user = contract.user;

    const fId = String(field.id || '').toLowerCase();
    const fLabel = String(field.label || '').toLowerCase();

    const normId = fId.replace(/[^a-z0-9]/g, '');
    const normLabel = fLabel.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');
    const isMatch = (keywords: string[]) => keywords.some(k => normId.includes(k) || normLabel.includes(k));

    // 1. Full Name / Họ tên
    if (
      isMatch(['fullname', 'name', 'ten', 'hoten', 'nguoilaodong', 'partyb', 'benb', 'ongba', 'nhanvien', 'employee', 'full_name']) ||
      normLabel.includes('hoten') || normLabel.includes('ten') || normLabel.includes('nguoiky') || normLabel.includes('benb')
    ) {
      return profile?.fullName || userFullName || user?.fullName || '';
    }

    // 2. Permanent Address / Địa chỉ thường trú / Hộ khẩu
    if (
      isMatch(['permanentaddress', 'thuongtru', 'diachithuongtru', 'noithuongtru', 'hokhau', 'diachihokhau']) ||
      normLabel.includes('thuongtru') || normLabel.includes('hokhau') ||
      (isMatch(['diachi', 'address']) && !isMatch(['tamtru', 'choo', 'temporary']))
    ) {
      return profile?.permanentAddress || profile?.temporaryAddress || '';
    }

    // 3. Temporary Address / Địa chỉ tạm trú / Chỗ ở hiện tại
    if (
      isMatch(['temporaryaddress', 'tamtru', 'diachitamtru', 'choo', 'choohientai', 'diachihientai']) ||
      normLabel.includes('tamtru') || normLabel.includes('choohientai')
    ) {
      return profile?.temporaryAddress || profile?.permanentAddress || '';
    }

    // 4. CCCD / CMND
    if (isMatch(['cccd', 'cmnd', 'cancuoc', 'chungminh', 'socccd', 'socmnd', 'idcard'])) {
      return profile?.idCardNumber || '';
    }

    // 5. CCCD Issue Date / Ngày cấp
    if (isMatch(['idcardissuedate', 'ngaycap', 'ngaycapcccd', 'issuedate']) || normLabel.includes('ngaycap')) {
      return profile?.idCardIssueDate ? formatDateToDDMMYYYY(profile.idCardIssueDate) : '';
    }

    // 6. CCCD Issue Place / Nơi cấp
    if (isMatch(['idcardissueplace', 'noicap', 'noicapcccd', 'issueplace']) || normLabel.includes('noicap')) {
      return profile?.idCardIssuePlace || '';
    }

    // 7. Phone / Số điện thoại
    if (isMatch(['phone', 'sdt', 'dienthoai', 'sodienthoai', 'mobile']) || normLabel.includes('dienthoai') || normLabel.includes('sdt')) {
      return user?.phone || '';
    }

    // 8. Email
    if (isMatch(['email', 'thudientu']) || normLabel.includes('email')) {
      return user?.email || '';
    }

    // 9. Date of Birth / Ngày sinh
    if (isMatch(['dob', 'sinh', 'ngaysinh', 'dateofbirth']) || normLabel.includes('ngaysinh')) {
      return profile?.dateOfBirth ? formatDateToDDMMYYYY(profile.dateOfBirth) : '';
    }

    // 10. Position / Chức vụ / Chức danh
    if (isMatch(['position', 'chucvu', 'chucdanh']) || normLabel.includes('chucvu') || normLabel.includes('chucdanh')) {
      return profile?.position?.name || contract.positionSnapshot?.name || '';
    }

    // 11. Gender / Giới tính
    if (isMatch(['gender', 'gioitinh']) || normLabel.includes('gioitinh')) {
      return profile?.gender === 'MALE' ? 'Nam' : profile?.gender === 'FEMALE' ? 'Nữ' : '';
    }

    // 12. Signing Date / Ngày ký / Hôm nay
    if (isMatch(['ngayky', 'homnay', 'today']) || normLabel === 'ngay' || normId === 'date' || normLabel === 'date') {
      return formatDateToDDMMYYYY(new Date());
    }

    if (field.id === 'fullName') return userFullName;

    return undefined;
  }

  private isDateField(field: any): boolean {
    if (field?.type === 'date') return true;
    const fId = String(field?.id || '').toLowerCase();
    const fLabel = String(field?.label || '').toLowerCase();
    const norm = (fId + ' ' + fLabel).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');
    return (
      norm.includes('ngaysinh') || norm.includes('dob') || norm.includes('dateofbirth') ||
      norm.includes('ngaycap') || norm.includes('issuedate') ||
      norm.includes('ngayky') || norm.includes('signingdate') ||
      norm.includes('ngaybatdau') || norm.includes('startdate') ||
      norm.includes('ngayketthuc') || norm.includes('enddate') ||
      norm.includes('ngaythang') || norm.includes('ngaytao') ||
      norm === 'ngay' || norm === 'date'
    );
  }
}

function formatDateToDDMMYYYY(val: any): string {
  if (!val) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    const d = String(val.getDate()).padStart(2, '0');
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const y = val.getFullYear();
    return `${d}-${m}-${y}`;
  }

  const str = String(val).trim();
  if (!str) return '';

  const dmyHyphenMatch = str.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dmyHyphenMatch) {
    const [, d, m, y] = dmyHyphenMatch;
    return `${d.padStart(2, '0')}-${m.padStart(2, '0')}-${y}`;
  }

  const dmySlashMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmySlashMatch) {
    const [, d, m, y] = dmySlashMatch;
    return `${d.padStart(2, '0')}-${m.padStart(2, '0')}-${y}`;
  }

  const ymdHyphenMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymdHyphenMatch) {
    const [, y, m, d] = ymdHyphenMatch;
    return `${d.padStart(2, '0')}-${m.padStart(2, '0')}-${y}`;
  }

  const ymdSlashMatch = str.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (ymdSlashMatch) {
    const [, y, m, d] = ymdSlashMatch;
    return `${d.padStart(2, '0')}-${m.padStart(2, '0')}-${y}`;
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime()) && str.length >= 8 && /[\d\-\/]/.test(str)) {
    const d = String(parsed.getDate()).padStart(2, '0');
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const y = parsed.getFullYear();
    return `${d}-${m}-${y}`;
  }

  return str;
}

