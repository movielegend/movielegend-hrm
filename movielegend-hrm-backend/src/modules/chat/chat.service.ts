import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CreateChatMessageDto } from './dto/chat.dto';
import { RealtimeEventsService } from '../realtime/realtime-events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';

import { DepartmentScopeService } from '../phase2-policy/department-scope.service';

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeEventsService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly scopes: DepartmentScopeService
  ) {}

  // Get or Create group for a department
  async getGroupForDepartment(departmentId: string) {
    const dept = await this.prisma.department.findUnique({ where: { id: departmentId } });
    if (!dept) throw new NotFoundException('Department not found');

    return this.prisma.chatGroup.upsert({
      where: { departmentId },
      create: {
        departmentId,
        name: `Nhóm ${dept.name}`,
        type: 'DEPARTMENT'
      },
      update: {}
    });
  }

  private async checkGroupAccess(group: any, actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser): Promise<boolean> {
    const userId = actor.userId;

    if (group.type === 'DEPARTMENT') {
      const isGlobalAdmin = actor.roles.includes('ADMIN') && (await this.scopes.getVisibleDepartmentIds(actor)) === null;
      if (isGlobalAdmin) return true;
      if (!group.departmentId) return false;
      const visibleDepts = await this.scopes.getVisibleDepartmentIds(actor);
      if (visibleDepts && visibleDepts.includes(group.departmentId)) {
        return true;
      }
      const dept = await this.prisma.department.findUnique({
        where: { id: group.departmentId },
        select: { leaderUserId: true }
      });
      if (dept?.leaderUserId === userId) return true;

      const deptMember = await this.prisma.departmentMember.findUnique({
        where: { departmentId_userId: { userId, departmentId: group.departmentId } }
      });
      if (deptMember && !deptMember.leftAt) return true;

      return false;
    }

    if (group.type === 'DIRECT' || group.type === 'CUSTOM' || group.type === 'TASK') {
      const member = await this.prisma.chatGroupMember.findUnique({
        where: { groupId_userId: { groupId: group.id, userId } }
      });
      return !!member;
    }

    return false;
  }

  async getMessages(groupId: string, actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser, skip: number = 0, take: number = 50) {
    const userId = actor.userId;
    const group = await this.prisma.chatGroup.findUnique({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Chat group not found');

    const hasAccess = await this.checkGroupAccess(group, actor);
    if (!hasAccess) {
      throw new ForbiddenException('You do not have permission to read this chat');
    }

    const member = await this.prisma.chatGroupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
      select: { clearedAt: true, joinedAt: true }
    });

    const whereClause: any = { groupId };
    
    if (member?.clearedAt) {
      whereClause.createdAt = { gt: member.clearedAt };
    }

    return this.prisma.chatMessage.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      include: {
        sender: { select: { id: true, userCode: true, roles: { include: { role: { select: { code: true, name: true } } } }, profile: { select: { fullName: true, avatarUrl: true } } } },
        replyTo: {
          select: {
            id: true,
            content: true,
            fileUrl: true,
            fileType: true,
            fileName: true,
            sender: { select: { id: true, userCode: true, profile: { select: { fullName: true, avatarUrl: true } } } }
          }
        }
      }
    });
  }

  async clearChatHistory(groupId: string, userId: string) {
    const member = await this.prisma.chatGroupMember.findUnique({
      where: { groupId_userId: { groupId, userId } }
    });

    const now = new Date();
    if (!member) {
      const group = await this.prisma.chatGroup.findUnique({ where: { id: groupId } });
      if (!group) throw new NotFoundException('Chat group not found');

      await this.prisma.chatGroupMember.create({
        data: {
          groupId,
          userId,
          clearedAt: now
        }
      });
    } else {
      await this.prisma.chatGroupMember.update({
        where: { groupId_userId: { groupId, userId } },
        data: { clearedAt: now }
      });
    }

    this.realtime?.emitToUser(userId, 'chat:conversation_deleted', { groupId, userId, clearedAt: now.toISOString() });

    return { success: true };
  }

  async sendMessage(actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser, groupId: string, dto: CreateChatMessageDto) {
    const userId = actor.userId;
    const group = await this.prisma.chatGroup.findUnique({
      where: { id: groupId },
      include: { members: { select: { userId: true } } }
    });
    if (!group) throw new NotFoundException('Chat group not found');

    const hasAccess = await this.checkGroupAccess(group, actor);
    if (!hasAccess) {
      throw new ForbiddenException('You do not have permission to send messages to this chat');
    }

    const message = await this.prisma.chatMessage.create({
      data: {
        groupId,
        senderId: userId,
        replyToId: dto.replyToId,
        content: dto.content,
        fileUrl: dto.fileUrl,
        fileType: dto.fileType,
        fileName: dto.fileName,
        mentions: dto.mentions ?? []
      },
      include: {
        sender: { select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } } },
        replyTo: {
          select: {
            id: true,
            content: true,
            fileUrl: true,
            fileType: true,
            fileName: true,
            sender: { select: { id: true, userCode: true, profile: { select: { fullName: true, avatarUrl: true } } } }
          }
        }
      }
    });

    const isAdmin = message.sender?.roles?.some((r: any) => r.role?.code?.toUpperCase().includes('ADMIN'));
    const senderName = isAdmin ? 'Admin' : (message.sender?.profile?.fullName ?? message.sender.userCode);

    // 1. Cập nhật thời gian hoạt động của nhóm chat ngay lập tức đồng bộ
    await this.prisma.chatGroup.update({
      where: { id: groupId },
      data: { updatedAt: new Date() }
    }).catch(() => {});

    // 2. Phát tín hiệu qua WebSocket ngay lập tức (0ms latency)
    this.realtime.emitToRoom(`group:${groupId}`, 'chat:message', message);
    this.realtime.emitToRoom('company', 'chat:group_updated', { groupId, latestMessage: message });
    // Đảm bảo tất cả thành viên nhận được tin ngay lập tức qua user/department room
    // (những room này auto-join khi kết nối, không phụ thuộc vào chat:join)
    if (group.type === 'DEPARTMENT' && group.departmentId) {
      // Department room được auto-join khi connect (từ JWT scopes)
      this.realtime.emitToDepartment(group.departmentId, 'chat:message', message);
    } else {
      // Với CUSTOM/DIRECT/TASK: emit trực tiếp tới user room của từng thành viên
      for (const m of group.members) {
        this.realtime.emitToUser(m.userId, 'chat:message', message);
      }
    }

    // 3. Chạy ngầm các tác vụ DB phụ và thông báo (Non-blocking async background)
    setImmediate(async () => {
      try {
        await this.prisma.chatGroupMember.upsert({
          where: { groupId_userId: { groupId, userId } },
          create: { groupId, userId, lastReadAt: new Date() },
          update: { lastReadAt: new Date() }
        }).catch(() => {});

        if (group.type === 'DEPARTMENT' && group.departmentId) {
          const deptMembers = await this.prisma.departmentMember.findMany({
            where: { departmentId: group.departmentId, leftAt: null },
            select: { userId: true }
          });
          for (const dm of deptMembers) {
            if (dm.userId !== userId) {
              this.realtime.emitToUser(dm.userId, 'chat:message', message);
            }
          }

          const notifyMembers = deptMembers.filter(m => m.userId !== userId);
          if (notifyMembers.length > 0) {
            await this.dispatchGroupChatNotifications(
              notifyMembers.map(m => m.userId),
              {
                group,
                message,
                senderId: userId,
                senderName,
                senderAvatarUrl: message.sender?.profile?.avatarUrl || null,
              },
            );
          }
        } else {
          const members = await this.prisma.chatGroupMember.findMany({
            where: { groupId }
          });
          for (const m of members) {
            if (m.userId !== userId) {
              this.realtime.emitToUser(m.userId, 'chat:message', message);
            }
          }

          const otherMembers = members.filter(m => m.userId !== userId);
          if (otherMembers.length > 0) {
            await this.dispatchGroupChatNotifications(
              otherMembers.map(m => m.userId),
              {
                group,
                message,
                senderId: userId,
                senderName,
                senderAvatarUrl: message.sender?.profile?.avatarUrl || null,
              },
            );
          }
        }
      } catch (err) {
        console.error('[ChatService] Background update/notification error:', err);
      }
    });

    return message;
  }

  /**
   * Dispatch chat notifications and split Firebase/Expo push alerts for @mentions and @All.
   */
  private async dispatchGroupChatNotifications(
    recipientIds: string[],
    params: {
      group: { id: string; name: string | null; type: string };
      message: { id: string; content: string | null; fileType: string | null; mentions: string[] };
      senderId: string;
      senderName: string;
      senderAvatarUrl: string | null;
    },
  ) {
    const { group, message, senderId, senderName, senderAvatarUrl } = params;
    const rawRecipients = Array.from(new Set(recipientIds)).filter((id) => id && id !== senderId);
    if (rawRecipients.length === 0) return;

    const mutedMembers = await this.prisma.chatGroupMember.findMany({
      where: {
        groupId: group.id,
        userId: { in: rawRecipients },
        isMuted: true,
      },
      select: { userId: true },
    });
    const mutedSet = new Set(mutedMembers.map((m) => m.userId));
    const uniqueRecipients = rawRecipients.filter((id) => !mutedSet.has(id));
    if (uniqueRecipients.length === 0) return;

    const notificationBody =
      message.content?.startsWith('GIPHY_STICKER:') ||
      message.content?.startsWith('LOTTIE_STICKER:') ||
      message.content?.startsWith('STATIC_STICKER:')
        ? '[Nhãn dán]'
        : message.content ??
          (message.fileType === 'IMAGE'
            ? '[Hình ảnh]'
            : message.fileType === 'AUDIO'
              ? '[Tin nhắn thoại]'
              : message.fileType === 'VIDEO'
                ? '[Video]'
                : '[Tệp tin đính kèm]');

    const mentionedSet = new Set((message.mentions ?? []).filter((id) => id && id !== senderId));
    const isGroupChat = group.type !== 'DIRECT';
    const mentionedUserIds = isGroupChat
      ? uniqueRecipients.filter((id) => mentionedSet.has(id))
      : [];
    const regularUserIds = isGroupChat
      ? uniqueRecipients.filter((id) => !mentionedSet.has(id))
      : uniqueRecipients;

    const isMentionAll =
      isGroupChat &&
      mentionedUserIds.length > 0 &&
      (/@all\b/i.test(message.content ?? '') ||
        (uniqueRecipients.length > 1 && mentionedUserIds.length === uniqueRecipients.length));

    const defaultGroupName =
      group.name || (group.type === 'DIRECT' ? senderName : group.type === 'DEPARTMENT' ? 'Phòng ban' : 'Nhóm chat');

    const baseMetadata = {
      groupId: group.id,
      messageId: message.id,
      groupName: group.name || (group.type === 'DIRECT' ? senderName : 'Chung'),
      groupType: group.type,
      senderId,
      senderName,
      senderAvatarUrl,
      fileType: message.fileType || null,
    };

    const payloads = await this.prisma.$transaction(async (tx) => {
      const created: Array<Awaited<ReturnType<NotificationsService['createForUsers']>>> = [];

      if (mentionedUserIds.length > 0) {
        const mentionTitle = isMentionAll
          ? `${senderName} đã nhắc đến tất cả mọi người trong ${defaultGroupName}`
          : `${senderName} đã nhắc đến bạn trong ${defaultGroupName}`;

        const mentionPayload = await this.notifications.createForUsers(tx as any, mentionedUserIds, {
          type: 'CHAT_MESSAGE',
          title: mentionTitle,
          body: notificationBody,
          metadata: {
            ...baseMetadata,
            isMention: true,
            isMentionAll,
          },
        });
        if (mentionPayload) created.push(mentionPayload);
      }

      if (regularUserIds.length > 0) {
        const regularTitle =
          group.type === 'DIRECT'
            ? senderName
            : group.name || (group.type === 'DEPARTMENT' ? 'Phòng ban' : 'Nhóm chat');

        const regularPayload = await this.notifications.createForUsers(tx as any, regularUserIds, {
          type: 'CHAT_MESSAGE',
          title: regularTitle,
          body: notificationBody,
          metadata: {
            ...baseMetadata,
            isMention: false,
            isMentionAll: false,
          },
        });
        if (regularPayload) created.push(regularPayload);
      }

      return created;
    });

    for (const payload of payloads) {
      if (payload) this.notifications.emitCreated(payload);
    }
  }

  private async getUnreadCounts(groupIds: string[], userId: string): Promise<Record<string, number>> {
    if (!groupIds || groupIds.length === 0) return {};

    const unreadCounts: Record<string, number> = {};
    for (const gid of groupIds) {
      unreadCounts[gid] = 0;
    }

    try {
      const formattedGroupIds = Prisma.join(groupIds.map(id => Prisma.sql`${id}::uuid`));
      const results: Array<{ groupId: string; count: number | bigint | string }> = await this.prisma.$queryRaw`
        SELECT 
          cm."groupId"::text as "groupId",
          COUNT(cm.id)::int as "count"
        FROM chat_messages cm
        LEFT JOIN chat_group_members cgm 
          ON cgm."groupId" = cm."groupId" AND cgm."userId" = ${userId}::uuid
        WHERE cm."groupId" IN (${formattedGroupIds})
          AND cm."senderId" != ${userId}::uuid
          AND (
            (cgm."lastReadAt" IS NOT NULL AND cm."createdAt" > cgm."lastReadAt")
            OR
            (cgm."lastReadAt" IS NULL AND (cgm."clearedAt" IS NULL OR cm."createdAt" > cgm."clearedAt"))
          )
        GROUP BY cm."groupId"
      `;

      for (const row of results) {
        unreadCounts[row.groupId] = Number(row.count) || 0;
      }
    } catch (err) {
      console.error('[ChatService] getUnreadCounts queryRaw error:', err);
    }

    return unreadCounts;
  }

  async getMyGroups(userId: string) {
    // 1. Get departments where user is a member OR leader
    const [memberships, ledDepartments, userRoles] = await Promise.all([
      this.prisma.departmentMember.findMany({
        where: { userId, leftAt: null },
        select: { departmentId: true, department: { select: { id: true, name: true, isActive: true } } }
      }),
      this.prisma.department.findMany({
        where: { leaderUserId: userId, isActive: true, deletedAt: null },
        select: { id: true, name: true }
      }),
      this.prisma.userRole.findMany({
        where: { userId },
        include: { role: true }
      })
    ]);

    const targetDeptIds = new Set<string>();
    memberships.forEach(m => {
      if (m.departmentId && m.department?.isActive) {
        targetDeptIds.add(m.departmentId);
      }
    });
    ledDepartments.forEach(d => targetDeptIds.add(d.id));

    // If user is ADMIN / SUPER_ADMIN and has 0 assigned departments, show all company departments
    const isAdminUser = userRoles.some(r => ['ADMIN', 'SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(r.role?.code?.toUpperCase() || ''));
    if (isAdminUser && targetDeptIds.size === 0) {
      const allDepts = await this.prisma.department.findMany({
        where: { isActive: true, deletedAt: null },
        select: { id: true }
      });
      allDepts.forEach(d => targetDeptIds.add(d.id));
    }

    const rawGroups: any[] = [];
    await Promise.all(
      Array.from(targetDeptIds).map(async (deptId) => {
        try {
          const group = await this.getGroupForDepartment(deptId);
          rawGroups.push(group);
        } catch (e) {
          // ignore if department not found
        }
      })
    );

    // Get ad-hoc chat groups (e.g., tasks) where user is a member
    const customMemberships = await this.prisma.chatGroupMember.findMany({
      where: { userId },
      select: { 
        group: {
          include: {
            members: {
              include: { user: { select: { id: true, userCode: true, profile: { select: { fullName: true, avatarUrl: true } } } } }
            }
          }
        } 
      }
    });
    for (const m of customMemberships) {
      if (m.group) {
        if (m.group.type === 'DEPARTMENT') {
          if (m.group.departmentId && targetDeptIds.has(m.group.departmentId)) {
            rawGroups.push(m.group);
          }
        } else {
          rawGroups.push(m.group);
        }
      }
    }

    // Lọc bỏ mọi nhóm trùng ID (Deduplicate)
    const uniqueGroupsMap = new Map<string, any>();
    for (const g of rawGroups) {
      if (g?.id && !uniqueGroupsMap.has(g.id)) {
        uniqueGroupsMap.set(g.id, g);
      }
    }
    const groups = Array.from(uniqueGroupsMap.values());

    const groupIds = groups.map(g => g.id);
    const directGroupIds = groups.filter(g => g.type === 'DIRECT').map(g => g.id);
    const deptIds = groups.filter(g => g.type === 'DEPARTMENT' && g.departmentId).map(g => g.departmentId!);

    const [unreadCountByGroup, latestMessages, directMembers, deptMembers, userMemberships] = await Promise.all([
      this.getUnreadCounts(groupIds, userId),
      groupIds.length > 0 ? this.prisma.chatMessage.findMany({
        where: { groupId: { in: groupIds } },
        orderBy: [{ groupId: 'asc' }, { createdAt: 'desc' }],
        distinct: ['groupId'],
        include: { sender: { select: { profile: { select: { fullName: true } } } } }
      }) : [],
      directGroupIds.length > 0 ? this.prisma.chatGroupMember.findMany({
        where: { groupId: { in: directGroupIds }, userId: { not: userId } },
        include: { user: { select: { userCode: true, profile: { select: { fullName: true, avatarUrl: true } } } } }
      }) : [],
      deptIds.length > 0 ? this.prisma.departmentMember.findMany({
        where: { departmentId: { in: deptIds }, leftAt: null },
        include: {
          user: {
            select: {
              id: true,
              userCode: true,
              profile: { select: { fullName: true, avatarUrl: true } }
            }
          }
        }
      }) : [],
      groupIds.length > 0 ? this.prisma.chatGroupMember.findMany({
        where: { groupId: { in: groupIds }, userId },
        select: { groupId: true, clearedAt: true }
      }) : []
    ]);

    const latestMessageMap = Object.fromEntries(latestMessages.map(m => [m.groupId, m]));
    const directMemberMap = Object.fromEntries(directMembers.map(m => [m.groupId, m]));
    const userClearedMap = new Map(userMemberships.map(m => [m.groupId, m.clearedAt]));
    const deptMemberMap: Record<string, any[]> = {};
    for (const dm of deptMembers) {
      if (!deptMemberMap[dm.departmentId]) {
        deptMemberMap[dm.departmentId] = [];
      }
      deptMemberMap[dm.departmentId].push({
        userId: dm.userId,
        user: dm.user
      });
    }

    const resultGroups = [];
    for (const group of groups) {
      const clearedAt = userClearedMap.get(group.id);
      let latestMessage: any = latestMessageMap[group.id];

      // If user has cleared chat, only count latestMessage if sent after clearedAt
      if (clearedAt && latestMessage) {
        if (new Date(latestMessage.createdAt) <= new Date(clearedAt)) {
          latestMessage = undefined;
        }
      }

      // Only hide direct conversation if cleared by user and no new messages
      if (group.type === 'DIRECT' && clearedAt && !latestMessage) {
        continue;
      }
      if (group.type === 'CUSTOM' && clearedAt && !latestMessage) {
        continue;
      }

      let finalName = group.name;
      let otherUserId: string | undefined;
      let otherUserAvatar: string | undefined;
      let members = (group as any).members;

      if (group.type === 'DEPARTMENT' && group.departmentId) {
        members = deptMemberMap[group.departmentId] || [];
      }

      if (group.type === 'DIRECT') {
        const otherMember = directMemberMap[group.id];
        if (otherMember?.user) {
          finalName = otherMember.user.profile?.fullName || otherMember.user.userCode || 'Người dùng';
          otherUserId = otherMember.userId;
          otherUserAvatar = otherMember.user.profile?.avatarUrl ?? undefined;
        }
      }

      resultGroups.push({
        ...group,
        members,
        name: finalName,
        otherUserId,
        otherUserAvatar,
        latestMessage,
        unreadCount: (clearedAt && !latestMessage) ? 0 : (unreadCountByGroup[group.id] || 0)
      });
    }

    resultGroups.sort((a, b) => {
      const timeA = Math.max(
        a.latestMessage?.createdAt ? new Date(a.latestMessage.createdAt).getTime() : 0,
        a.updatedAt ? new Date(a.updatedAt).getTime() : 0,
        a.createdAt ? new Date(a.createdAt).getTime() : 0
      );
      const timeB = Math.max(
        b.latestMessage?.createdAt ? new Date(b.latestMessage.createdAt).getTime() : 0,
        b.updatedAt ? new Date(b.updatedAt).getTime() : 0,
        b.createdAt ? new Date(b.createdAt).getTime() : 0
      );
      return timeB - timeA;
    });

    return resultGroups;
  }

  async getGroupMembers(groupId: string, actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser) {
    const group = await this.prisma.chatGroup.findUnique({
      where: { id: groupId },
      include: {
        members: {
          include: {
            user: {
              select: {
                id: true,
                userCode: true,
                profile: { select: { fullName: true, avatarUrl: true } }
              }
            }
          }
        }
      }
    });
    if (!group) throw new NotFoundException('Chat group not found');

    const hasAccess = await this.checkGroupAccess(group, actor);
    if (!hasAccess) {
      throw new ForbiddenException('You do not have permission to view members of this chat group');
    }

    if (group.type === 'DEPARTMENT' && group.departmentId) {
      const deptMembers = await this.prisma.departmentMember.findMany({
        where: { departmentId: group.departmentId, leftAt: null },
        include: {
          user: {
            select: {
              id: true,
              userCode: true,
              profile: { select: { fullName: true, avatarUrl: true } }
            }
          }
        }
      });
      return deptMembers.map(dm => ({
        id: dm.userId,
        userId: dm.userId,
        userCode: dm.user?.userCode || '',
        fullName: dm.user?.profile?.fullName || dm.user?.userCode || 'Thành viên',
        avatarUrl: dm.user?.profile?.avatarUrl || null,
        user: dm.user,
      }));
    }

    const rawMembers = [...(group.members || [])].sort((a, b) => {
      const diff = new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime();
      if (diff !== 0) return diff;
      return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
    });
    const hasExplicitAdmin = rawMembers.some((m) => m.role === 'ADMIN');

    return rawMembers.map((m, index) => {
      const effectiveRole =
        group.type === 'CUSTOM'
          ? m.role === 'ADMIN' ||
            (group.createdById && m.userId === group.createdById) ||
            (!hasExplicitAdmin && index === 0)
            ? 'ADMIN'
            : 'MEMBER'
          : m.role || 'MEMBER';
      return {
        id: m.userId,
        userId: m.userId,
        userCode: m.user?.userCode || '',
        fullName: m.user?.profile?.fullName || m.user?.userCode || 'Thành viên',
        avatarUrl: m.user?.profile?.avatarUrl || null,
        role: effectiveRole,
        isCreator: Boolean(group.createdById && m.userId === group.createdById),
        user: m.user,
      };
    });
  }

  async createTaskGroup(taskId: string, name: string, memberIds: string[]) {
    return this.prisma.chatGroup.create({
      data: {
        taskId,
        name,
        type: 'TASK',
        members: {
          create: memberIds.map(userId => ({ userId }))
        }
      }
    });
  }

  async createDirectChat(userId1: string, userId2: string) {
    // Check if direct chat already exists
    const existingGroups = await this.prisma.chatGroup.findMany({
      where: {
        type: 'DIRECT',
        members: {
          every: {
            userId: { in: [userId1, userId2] }
          }
        }
      },
      include: {
        members: true
      }
    });

    // We must ensure the group has EXACTLY these 2 members
    const group = existingGroups.find(g => g.members.length === 2);
    if (group) {
      await this.prisma.chatGroupMember.updateMany({
        where: { groupId: group.id, userId: userId1 },
        data: { clearedAt: null }
      });
      return group;
    }

    // Create new direct chat
    return this.prisma.chatGroup.create({
      data: {
        type: 'DIRECT',
        members: {
          create: [{ userId: userId1 }, { userId: userId2 }]
        }
      },
      include: {
        members: {
          include: {
            user: {
              select: {
                id: true,
                userCode: true,
                profile: { select: { fullName: true, avatarUrl: true } }
              }
            }
          }
        }
      }
    });
  }

  async createCustomGroup(creatorId: string, name: string, memberIds: string[]) {
    const allMembers = Array.from(new Set([creatorId, ...memberIds]));
    return this.prisma.chatGroup.create({
      data: {
        name,
        type: 'CUSTOM',
        createdById: creatorId,
        members: {
          create: allMembers.map(userId => ({
            userId,
            role: userId === creatorId ? 'ADMIN' : 'MEMBER',
          }))
        }
      }
    });
  }

  async getAllGroups(actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser, search?: string) {
    const visibleDepts = await this.scopes.getVisibleDepartmentIds(actor);
    
    // Auto-ensure department chat groups exist for all visible active departments
    try {
      const activeDepts = await this.prisma.department.findMany({
        where: {
          isActive: true,
          deletedAt: null,
          ...(visibleDepts !== null ? { id: { in: visibleDepts } } : {})
        },
        select: { id: true }
      });
      await Promise.all(activeDepts.map(d => this.getGroupForDepartment(d.id)));
    } catch (e) {
      console.error('[ChatService] Error auto-ensuring department groups:', e);
    }

    // Chỉ lấy nhóm DEPARTMENT trong phạm vi quản lý; còn các nhóm riêng (CUSTOM/TASK/DIRECT)
    // chỉ hiển thị nếu chính tài khoản đó là thành viên trong nhóm.
    const groupTypesFilter: any[] = [];

    if (visibleDepts === null) {
      groupTypesFilter.push({ type: 'DEPARTMENT' });
    } else if (visibleDepts.length > 0) {
      groupTypesFilter.push({ type: 'DEPARTMENT', departmentId: { in: visibleDepts } });
    }

    const groups = await this.prisma.chatGroup.findMany({
      where: {
        AND: [
          search ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { department: { name: { contains: search, mode: 'insensitive' } } }
            ]
          } : {},
          {
            OR: [
              ...groupTypesFilter,
              { members: { some: { userId: actor.userId } } }
            ]
          }
        ]
      },
      include: {
        department: { select: { name: true } },
        task: { select: { title: true } },
        _count: { select: { members: true, messages: true } },
        members: {
          include: { user: { select: { id: true, userCode: true, profile: { select: { fullName: true, avatarUrl: true } } } } }
        }
      },
      orderBy: { updatedAt: 'desc' }
    });

    // Batch fetch department members for department groups
    const deptIds = groups.filter(g => g.type === 'DEPARTMENT' && g.departmentId).map(g => g.departmentId!);
    const deptMembers = deptIds.length > 0 ? await this.prisma.departmentMember.findMany({
      where: { departmentId: { in: deptIds }, leftAt: null },
      include: {
        user: {
          select: {
            id: true,
            userCode: true,
            profile: { select: { fullName: true, avatarUrl: true } }
          }
        }
      }
    }) : [];
    const deptMemberMap: Record<string, any[]> = {};
    for (const dm of deptMembers) {
      if (!deptMemberMap[dm.departmentId]) {
        deptMemberMap[dm.departmentId] = [];
      }
      deptMemberMap[dm.departmentId].push({
        userId: dm.userId,
        user: dm.user
      });
    }

    const groupIds = groups.map(g => g.id);
    const [unreadCountByGroup, latestMessages, userMemberships] = await Promise.all([
      this.getUnreadCounts(groupIds, actor.userId),
      groupIds.length > 0 ? this.prisma.chatMessage.findMany({
        where: { groupId: { in: groupIds } },
        orderBy: [{ groupId: 'asc' }, { createdAt: 'desc' }],
        distinct: ['groupId'],
        include: {
          sender: {
            select: {
              id: true,
              userCode: true,
              profile: { select: { fullName: true, avatarUrl: true } }
            }
          }
        }
      }) : [],
      groupIds.length > 0 ? this.prisma.chatGroupMember.findMany({
        where: { groupId: { in: groupIds }, userId: actor.userId },
        select: { groupId: true, clearedAt: true }
      }) : []
    ]);
    const latestMessageMap = Object.fromEntries(latestMessages.map(m => [m.groupId, m]));
    const userClearedMap = new Map(userMemberships.map(m => [m.groupId, m.clearedAt]));

    const resultGroups = [];
    for (const group of groups) {
      const clearedAt = userClearedMap.get(group.id);
      let latestMessage: any = latestMessageMap[group.id];

      // If user has cleared chat, only count latestMessage if sent after clearedAt
      if (clearedAt && latestMessage) {
        if (new Date(latestMessage.createdAt) <= new Date(clearedAt)) {
          latestMessage = undefined;
        }
      }

      // If it is a DIRECT conversation without messages (or cleared), hide from recent list
      if (group.type === 'DIRECT' && !latestMessage) {
        continue;
      }
      if (group.type === 'CUSTOM' && clearedAt && !latestMessage) {
        continue;
      }

      let finalName = group.name;
      let otherUserId: string | undefined;
      let otherUserAvatar: string | undefined;
      let members = (group as any).members;

      if (group.type === 'DEPARTMENT' && group.departmentId) {
        members = deptMemberMap[group.departmentId] || [];
      }

      if (group.type === 'DIRECT' && group.members?.length === 2) {
        const otherMember = group.members.find((m: any) => m.userId !== actor.userId) || group.members[0];
        if (otherMember?.user) {
          finalName = otherMember.user.profile?.fullName || otherMember.user.userCode || 'Người dùng';
          otherUserId = otherMember.userId;
          otherUserAvatar = otherMember.user.profile?.avatarUrl ?? undefined;
        }
      } else if (group.type === 'DEPARTMENT' && group.department?.name) {
        finalName = group.department.name;
      } else if (group.type === 'TASK' && group.task?.title) {
        finalName = group.task.title;
      }

      resultGroups.push({
        ...group,
        members,
        name: finalName,
        otherUserId,
        otherUserAvatar,
        latestMessage,
        unreadCount: (clearedAt && !latestMessage) ? 0 : (unreadCountByGroup[group.id] || 0)
      });
    }

    resultGroups.sort((a, b) => {
      const timeA = Math.max(
        a.latestMessage?.createdAt ? new Date(a.latestMessage.createdAt).getTime() : 0,
        a.updatedAt ? new Date(a.updatedAt).getTime() : 0,
        a.createdAt ? new Date(a.createdAt).getTime() : 0
      );
      const timeB = Math.max(
        b.latestMessage?.createdAt ? new Date(b.latestMessage.createdAt).getTime() : 0,
        b.updatedAt ? new Date(b.updatedAt).getTime() : 0,
        b.createdAt ? new Date(b.createdAt).getTime() : 0
      );
      return timeB - timeA;
    });

    return resultGroups;
  }

  async markGroupAsRead(groupId: string, userId: string) {
    const group = await this.prisma.chatGroup.findUnique({
      where: { id: groupId },
      select: { id: true, type: true, departmentId: true }
    });
    if (!group) return { success: false };

    let canUpsertMember = true;
    if (group.type === 'DEPARTMENT' && group.departmentId) {
      const [dept, deptMember, userRoles] = await Promise.all([
        this.prisma.department.findUnique({
          where: { id: group.departmentId },
          select: { leaderUserId: true }
        }),
        this.prisma.departmentMember.findUnique({
          where: { departmentId_userId: { userId, departmentId: group.departmentId } },
          select: { leftAt: true }
        }),
        this.prisma.userRole.findMany({
          where: { userId },
          include: { role: true }
        })
      ]);
      const isLeader = dept?.leaderUserId === userId;
      const isMember = deptMember && !deptMember.leftAt;
      const isAdmin = userRoles.some(r => ['ADMIN', 'SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(r.role?.code?.toUpperCase() || ''));
      if (!isLeader && !isMember && !isAdmin) {
        canUpsertMember = false;
      }
    }

    const unreadChatNotifications = await this.prisma.notificationTarget.findMany({
      where: {
        userId,
        readAt: null,
        notification: { type: 'CHAT_MESSAGE' }
      },
      include: { notification: { select: { id: true, metadata: true } } }
    });

    const targetIdsToUpdate: string[] = [];
    for (const target of unreadChatNotifications) {
      const metadata = target.notification.metadata as any;
      if (metadata && metadata.groupId === groupId) {
        targetIdsToUpdate.push(target.id);
      }
    }

    if (targetIdsToUpdate.length > 0) {
      await this.prisma.notificationTarget.updateMany({
        where: { id: { in: targetIdsToUpdate } },
        data: { readAt: new Date() }
      });
    }

    if (canUpsertMember) {
      // Update lastReadAt on ChatGroupMember (upsert to handle users who are viewing without explicit ChatGroupMember record)
      await this.prisma.chatGroupMember.upsert({
        where: { groupId_userId: { groupId, userId } },
        create: { groupId, userId, lastReadAt: new Date() },
        update: { lastReadAt: new Date() }
      });
    }

    this.realtime.emitToRoom(`group:${groupId}`, 'chat:group_read', { groupId, userId, readAt: new Date() });

    return { success: true, markedCount: targetIdsToUpdate.length };
  }

  async deleteGroup(groupId: string, actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser) {
    const userId = actor.userId;
    const group = await this.prisma.chatGroup.findUnique({
      where: { id: groupId },
      include: { members: true }
    });
    
    if (!group) throw new NotFoundException('Chat group not found');

    const isMember = group.members.some(m => m.userId === userId);

    const isGlobalAdmin = actor.roles.includes('ADMIN') && (await this.scopes.getVisibleDepartmentIds(actor)) === null;
    const visibleDepts = await this.scopes.getVisibleDepartmentIds(actor) ?? [];
    const isRegionalAdminWithAccess = group.type === 'DEPARTMENT' && group.departmentId && visibleDepts.includes(group.departmentId);
    
    const hasAdminAccess = isGlobalAdmin || !!isRegionalAdminWithAccess;

    if (!hasAdminAccess && !isMember) {
      throw new ForbiddenException('You do not have permission to delete this group');
    }

    if (!hasAdminAccess && group.type !== 'DIRECT') {
      throw new ForbiddenException('Only admin can delete non-direct chat groups');
    }

    await this.prisma.$transaction(async (tx) => {
      if (hasAdminAccess) {
        await tx.chatGroup.delete({ where: { id: groupId } });
      } else {
        await tx.chatGroupMember.delete({ where: { groupId_userId: { groupId, userId } } });
        const remaining = await tx.chatGroupMember.count({ where: { groupId } });
        if (remaining === 0) {
          await tx.chatGroup.delete({ where: { id: groupId } });
        }
      }
    });

    return { success: true };
  }

  async deleteMessage(groupId: string, messageId: string, actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser) {
    const userId = actor.userId;
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: { group: true }
    });

    if (!message) throw new NotFoundException('Message not found');
    if (message.groupId !== groupId) throw new ForbiddenException('Message does not belong to this group');

    const group = message.group;
    const isGlobalAdmin = actor.roles.includes('ADMIN') && (await this.scopes.getVisibleDepartmentIds(actor)) === null;
    const visibleDepts = await this.scopes.getVisibleDepartmentIds(actor) ?? [];
    const isRegionalAdminWithAccess = group.type === 'DEPARTMENT' && group.departmentId && visibleDepts.includes(group.departmentId);
    
    const hasAdminAccess = isGlobalAdmin || !!isRegionalAdminWithAccess;

    if (message.senderId !== userId && !hasAdminAccess) {
      throw new ForbiddenException('You can only recall your own messages');
    }

    // Nếu có file đính kèm, cần xóa trên storage
    if (message.fileUrl && !message.content?.startsWith('LOTTIE_STICKER:') && !message.content?.startsWith('STATIC_STICKER:') && !message.content?.startsWith('GIPHY_STICKER:')) {
      const storageKey = this.storage.extractKeyFromUrl(message.fileUrl);
      if (storageKey) {
        await this.storage.delete(storageKey);
      }
    }

    const updatedMessage = await this.prisma.chatMessage.update({
      where: { id: messageId },
      data: {
        content: 'Tin nhắn đã bị thu hồi',
        fileUrl: null,
        fileType: null,
        fileName: null,
      },
      include: {
        sender: { select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } } }
      }
    });

    // Phát tín hiệu WebSocket tức thì cho các thành viên trong nhóm
    this.realtime.emitToRoom(`group:${groupId}`, 'chat:message_recalled', { groupId, messageId, message: updatedMessage });
    this.realtime.emitToRoom(`group:${groupId}`, 'chat:message', updatedMessage);

    return { success: true, message: updatedMessage };
  }

  async reactToMessage(groupId: string, messageId: string, emoji: string, actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser) {
    const userId = actor.userId;
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: { group: true }
    });

    if (!message) throw new NotFoundException('Message not found');
    if (message.groupId !== groupId) throw new ForbiddenException('Message does not belong to this group');

    let currentReactions: Record<string, string> = {};
    if (message.reactions && typeof message.reactions === 'object') {
      currentReactions = { ...(message.reactions as Record<string, string>) };
    }

    // Toggle logic: if user clicked the same emoji -> remove it. Otherwise, set emoji.
    if (currentReactions[userId] === emoji) {
      delete currentReactions[userId];
    } else {
      currentReactions[userId] = emoji;
    }

    await this.prisma.chatMessage.update({
      where: { id: messageId },
      data: {
        reactions: currentReactions
      }
    });

    // Realtime broadcast to all group members
    this.realtime.emitToRoom(`group:${groupId}`, 'chat:message_reacted', {
      groupId,
      messageId,
      userId,
      emoji,
      reactions: currentReactions
    });

    return { success: true, reactions: currentReactions };
  }

  async getMessageReactionDetails(groupId: string, messageId: string) {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      select: { id: true, groupId: true, reactions: true }
    });
    if (!message || message.groupId !== groupId) throw new NotFoundException('Message not found');

    const reactionsMap = (message.reactions as Record<string, string>) || {};
    const userIds = Object.keys(reactionsMap);
    if (userIds.length === 0) return [];

    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: {
        id: true,
        userCode: true,
        profile: { select: { fullName: true, avatarUrl: true } }
      }
    });

    return users.map(u => ({
      user: {
        id: u.id,
        userCode: u.userCode,
        fullName: u.profile?.fullName || u.userCode,
        avatarUrl: u.profile?.avatarUrl
      },
      emoji: reactionsMap[u.id]
    }));
  }

  async getMessageSeenDetails(groupId: string, messageId: string) {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      select: { id: true, groupId: true, createdAt: true }
    });
    if (!message || message.groupId !== groupId) throw new NotFoundException('Message not found');

    // Get group members who read messages on or after this message's createdAt
    const members = await this.prisma.chatGroupMember.findMany({
      where: { groupId },
      include: {
        user: {
          select: {
            id: true,
            userCode: true,
            profile: { select: { fullName: true, avatarUrl: true } }
          }
        }
      }
    });

    return members
      .filter(m => m.lastReadAt && new Date(m.lastReadAt) >= new Date(message.createdAt))
      .map(m => ({
        user: {
          id: m.user.id,
          userCode: m.user.userCode,
          fullName: m.user.profile?.fullName || m.user.userCode,
          avatarUrl: m.user.profile?.avatarUrl
        },
        readAt: m.lastReadAt
      }));
  }

  async updateGroup(
    groupId: string,
    body: {
      name?: string;
      avatarUrl?: string | null;
      themeKey?: string | null;
      backgroundUrl?: string | null;
    },
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
  ) {
    const group = await this.prisma.chatGroup.findUnique({
      where: { id: groupId },
      include: { members: { select: { userId: true } } },
    });
    if (!group) throw new NotFoundException('Chat group not found');
    const hasAccess = await this.checkGroupAccess(group, actor);
    if (!hasAccess) throw new ForbiddenException('Bạn không có quyền chỉnh sửa nhóm này');
    if (group.type === 'DIRECT' && (body.name !== undefined || body.avatarUrl !== undefined)) {
      throw new ForbiddenException('Không thể đổi tên đoạn chat 1-1');
    }

    const updated = await this.prisma.chatGroup.update({
      where: { id: groupId },
      data: {
        ...(body.name !== undefined && body.name.trim() ? { name: body.name.trim() } : {}),
        ...(body.avatarUrl !== undefined ? { avatarUrl: body.avatarUrl } : {}),
        ...(body.themeKey !== undefined ? { themeKey: body.themeKey } : {}),
        ...(body.backgroundUrl !== undefined ? { backgroundUrl: body.backgroundUrl } : {}),
      },
    });

    this.realtime.emitToRoom(`group:${groupId}`, 'chat:group_updated', { groupId, group: updated });
    this.realtime.emitToRoom('company', 'chat:group_updated', { groupId, group: updated });
    return updated;
  }

  async addGroupMembers(
    groupId: string,
    userIds: string[],
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
  ) {
    const group = await this.prisma.chatGroup.findUnique({
      where: { id: groupId },
      include: { members: { select: { userId: true } } },
    });
    if (!group) throw new NotFoundException('Chat group not found');
    const hasAccess = await this.checkGroupAccess(group, actor);
    if (!hasAccess) throw new ForbiddenException('Bạn không có quyền thêm thành viên');
    if (group.type === 'DIRECT') {
      throw new ForbiddenException('Không thể thêm thành viên vào đoạn chat 1-1');
    }

    const existingIds = new Set(group.members.map((m) => m.userId));
    const toAdd = Array.from(new Set(userIds || [])).filter((id) => id && !existingIds.has(id));
    if (toAdd.length > 0) {
      await this.prisma.chatGroupMember.createMany({
        data: toAdd.map((userId) => ({ groupId, userId })),
        skipDuplicates: true,
      });
      for (const uid of toAdd) {
        this.realtime.emitToUser(uid, 'chat:group_updated', { groupId });
      }
    }
    this.realtime.emitToRoom(`group:${groupId}`, 'chat:group_updated', { groupId });
    return { success: true, addedCount: toAdd.length };
  }

  private async isGroupAdmin(group: { id: string; createdById?: string | null }, userId: string): Promise<boolean> {
    if (group.createdById && group.createdById === userId) return true;
    const members = await this.prisma.chatGroupMember.findMany({
      where: { groupId: group.id },
      orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
      select: { userId: true, role: true },
    });
    const me = members.find((m) => m.userId === userId);
    if (!me) return false;
    if (me.role === 'ADMIN') return true;
    const hasExplicitAdmin = members.some((m) => m.role === 'ADMIN');
    return !hasExplicitAdmin && members[0]?.userId === userId;
  }

  async removeGroupMember(
    groupId: string,
    targetUserId: string,
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
  ) {
    const group = await this.prisma.chatGroup.findUnique({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Chat group not found');
    if (group.type !== 'CUSTOM') {
      throw new ForbiddenException('Chỉ có thể xóa thành viên trong nhóm chat tùy chỉnh');
    }
    const isAdmin = await this.isGroupAdmin(group, actor.userId);
    if (!isAdmin) {
      throw new ForbiddenException('Chỉ quản trị viên nhóm mới có quyền xóa thành viên');
    }
    if (targetUserId === actor.userId) {
      throw new ForbiddenException('Vui lòng dùng chức năng Rời khỏi đoạn chat để rời nhóm');
    }
    if (group.createdById && targetUserId === group.createdById) {
      throw new ForbiddenException('Không thể xóa người tạo nhóm khỏi đoạn chat');
    }

    const targetMember = await this.prisma.chatGroupMember.findUnique({
      where: { groupId_userId: { groupId, userId: targetUserId } },
      select: { role: true },
    });
    if (!targetMember) {
      throw new NotFoundException('Thành viên không tồn tại trong nhóm');
    }
    const isCreatorActor = Boolean(group.createdById && group.createdById === actor.userId);
    if (targetMember.role === 'ADMIN' && !isCreatorActor) {
      throw new ForbiddenException('Chỉ trưởng nhóm (người tạo nhóm) mới có quyền xóa quản trị viên khác');
    }

    await this.prisma.chatGroupMember.deleteMany({
      where: { groupId, userId: targetUserId },
    });

    this.realtime.emitToUser(targetUserId, 'chat:group_updated', { groupId, removed: true });
    this.realtime.emitToRoom(`group:${groupId}`, 'chat:group_updated', { groupId });
    return { success: true };
  }

  async updateGroupMemberRole(
    groupId: string,
    targetUserId: string,
    role: 'ADMIN' | 'MEMBER',
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
  ) {
    if (role !== 'ADMIN' && role !== 'MEMBER') {
      throw new ForbiddenException('Vai trò không hợp lệ');
    }
    const group = await this.prisma.chatGroup.findUnique({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Chat group not found');
    if (group.type !== 'CUSTOM') {
      throw new ForbiddenException('Chỉ có thể phân quyền trong nhóm chat tùy chỉnh');
    }
    const isAdmin = await this.isGroupAdmin(group, actor.userId);
    if (!isAdmin) {
      throw new ForbiddenException('Chỉ quản trị viên nhóm mới có quyền cấp hoặc gỡ quyền quản trị');
    }
    if (group.createdById && targetUserId === group.createdById && role !== 'ADMIN') {
      throw new ForbiddenException('Không thể gỡ quyền quản trị viên của người tạo nhóm');
    }

    const targetMember = await this.prisma.chatGroupMember.findUnique({
      where: { groupId_userId: { groupId, userId: targetUserId } },
    });
    if (!targetMember) {
      throw new NotFoundException('Thành viên không tồn tại trong nhóm');
    }
    const isCreatorActor = Boolean(group.createdById && group.createdById === actor.userId);
    if (targetMember.role === 'ADMIN' && role === 'MEMBER' && !isCreatorActor) {
      throw new ForbiddenException('Chỉ trưởng nhóm (người tạo nhóm) mới có quyền gỡ quyền quản trị viên khác');
    }

    if (role === 'MEMBER') {
      const otherAdmins = await this.prisma.chatGroupMember.count({
        where: { groupId, role: 'ADMIN', userId: { not: targetUserId } },
      });
      if (otherAdmins === 0 && (!group.createdById || group.createdById === targetUserId)) {
        throw new ForbiddenException('Nhóm phải có ít nhất 1 quản trị viên');
      }
    }

    await this.prisma.chatGroupMember.update({
      where: { groupId_userId: { groupId, userId: targetUserId } },
      data: { role },
    });

    this.realtime.emitToRoom(`group:${groupId}`, 'chat:group_updated', { groupId });
    return { success: true, userId: targetUserId, role };
  }

  async transferGroupOwnership(
    groupId: string,
    newOwnerId: string,
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
  ) {
    const group = await this.prisma.chatGroup.findUnique({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Chat group not found');
    if (group.type !== 'CUSTOM') {
      throw new ForbiddenException('Chỉ có thể chuyển quyền trưởng nhóm trong nhóm tùy chỉnh');
    }
    const isCreatorOrFallbackAdmin = group.createdById
      ? group.createdById === actor.userId
      : await this.isGroupAdmin(group, actor.userId);
    if (!isCreatorOrFallbackAdmin) {
      throw new ForbiddenException('Chỉ trưởng nhóm hiện tại mới có quyền chuyển giao quyền trưởng nhóm');
    }
    if (!newOwnerId || newOwnerId === actor.userId) {
      throw new ForbiddenException('Vui lòng chọn thành viên khác để chuyển quyền trưởng nhóm');
    }
    const targetMember = await this.prisma.chatGroupMember.findUnique({
      where: { groupId_userId: { groupId, userId: newOwnerId } },
    });
    if (!targetMember) {
      throw new NotFoundException('Thành viên không tồn tại trong nhóm');
    }

    await this.prisma.$transaction([
      this.prisma.chatGroup.update({
        where: { id: groupId },
        data: { createdById: newOwnerId },
      }),
      this.prisma.chatGroupMember.update({
        where: { groupId_userId: { groupId, userId: newOwnerId } },
        data: { role: 'ADMIN' },
      }),
      this.prisma.chatGroupMember.update({
        where: { groupId_userId: { groupId, userId: actor.userId } },
        data: { role: 'MEMBER' },
      }),
    ]);

    this.realtime.emitToRoom(`group:${groupId}`, 'chat:group_updated', { groupId });
    return { success: true, newOwnerId };
  }

  async leaveGroup(
    groupId: string,
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
    newAdminId?: string,
  ) {
    const group = await this.prisma.chatGroup.findUnique({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Chat group not found');
    if (group.type !== 'CUSTOM') {
      throw new ForbiddenException('Chỉ có thể rời khỏi nhóm chat tùy chỉnh');
    }

    const allMembers = await this.prisma.chatGroupMember.findMany({
      where: { groupId },
      orderBy: { joinedAt: 'asc' },
      select: { userId: true, role: true },
    });
    const remaining = allMembers.filter((m) => m.userId !== actor.userId);
    const hasOtherAdmin = remaining.some((m) => m.role === 'ADMIN');

    if (remaining.length > 0 && !hasOtherAdmin) {
      const successorId =
        newAdminId && remaining.some((m) => m.userId === newAdminId)
          ? newAdminId
          : remaining[0].userId;
      await this.prisma.chatGroupMember.update({
        where: { groupId_userId: { groupId, userId: successorId } },
        data: { role: 'ADMIN' },
      });
      if (group.createdById === actor.userId) {
        await this.prisma.chatGroup.update({
          where: { id: groupId },
          data: { createdById: successorId },
        });
      }
    }

    await this.prisma.chatGroupMember.deleteMany({
      where: { groupId, userId: actor.userId },
    });
    this.realtime.emitToUser(actor.userId, 'chat:group_updated', { groupId, left: true });
    this.realtime.emitToRoom(`group:${groupId}`, 'chat:group_updated', { groupId });
    return { success: true };
  }

  async getGroupMedia(
    groupId: string,
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
    type?: 'IMAGE' | 'FILE' | 'LINK',
  ) {
    const group = await this.prisma.chatGroup.findUnique({
      where: { id: groupId },
      include: { members: { select: { userId: true } } },
    });
    if (!group) throw new NotFoundException('Chat group not found');
    const hasAccess = await this.checkGroupAccess(group, actor);
    if (!hasAccess) throw new ForbiddenException('Không có quyền xem dữ liệu nhóm này');

    const messages = await this.prisma.chatMessage.findMany({
      where: {
        groupId,
        OR: [
          { fileUrl: { not: null } },
          { content: { contains: 'http', mode: 'insensitive' } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
      select: {
        id: true,
        content: true,
        fileUrl: true,
        fileType: true,
        fileName: true,
        createdAt: true,
        sender: {
          select: {
            id: true,
            userCode: true,
            profile: { select: { fullName: true } },
          },
        },
      },
    });

    const items = messages.filter((m) => {
      const ft = String(m.fileType || '').toUpperCase();
      const url = String(m.fileUrl || '').toLowerCase();
      const content = String(m.content || '');
      const isSticker =
        content.startsWith('GIPHY_STICKER:') ||
        content.startsWith('LOTTIE_STICKER:') ||
        content.startsWith('STATIC_STICKER:');
      const isImg =
        ft === 'IMAGE' ||
        ft === 'IMAGE_ALBUM' ||
        ft.startsWith('IMAGE/') ||
        /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(url);
      const hasHttp = !isSticker && /https?:\/\/\S+/i.test(content);
      if (type === 'IMAGE') return isImg && Boolean(m.fileUrl);
      if (type === 'FILE') return Boolean(m.fileUrl) && !isImg;
      if (type === 'LINK') return hasHttp;
      return true;
    });

    return { items };
  }

  async searchGroupMessages(
    groupId: string,
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
    q: string,
  ) {
    const group = await this.prisma.chatGroup.findUnique({
      where: { id: groupId },
      include: { members: { select: { userId: true } } },
    });
    if (!group) throw new NotFoundException('Chat group not found');
    const hasAccess = await this.checkGroupAccess(group, actor);
    if (!hasAccess) throw new ForbiddenException('Không có quyền tìm kiếm trong nhóm này');

    const trimmed = q.trim();
    if (!trimmed) return { items: [] };

    const items = await this.prisma.chatMessage.findMany({
      where: {
        groupId,
        content: { contains: trimmed, mode: 'insensitive' },
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
      select: {
        id: true,
        content: true,
        createdAt: true,
        sender: {
          select: {
            id: true,
            userCode: true,
            profile: { select: { fullName: true, avatarUrl: true } },
          },
        },
      },
    });

    return { items };
  }

  async togglePinMessage(
    groupId: string,
    messageId: string,
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
  ) {
    const group = await this.prisma.chatGroup.findUnique({
      where: { id: groupId },
      include: { members: { select: { userId: true } } },
    });
    if (!group) throw new NotFoundException('Chat group not found');
    const hasAccess = await this.checkGroupAccess(group, actor);
    if (!hasAccess) throw new ForbiddenException('Không có quyền ghim tin nhắn');

    const msg = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      select: { id: true, groupId: true, pinnedAt: true },
    });
    if (!msg || msg.groupId !== groupId) throw new NotFoundException('Message not found');

    const nextPinned = !msg.pinnedAt;
    const updated = await this.prisma.chatMessage.update({
      where: { id: messageId },
      data: {
        pinnedAt: nextPinned ? new Date() : null,
        pinnedById: nextPinned ? actor.userId : null,
      },
    });

    this.realtime.emitToRoom(`group:${groupId}`, 'chat:group_updated', { groupId });
    return { pinned: nextPinned, message: updated };
  }

  async getPinnedMessages(
    groupId: string,
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
  ) {
    const group = await this.prisma.chatGroup.findUnique({
      where: { id: groupId },
      include: { members: { select: { userId: true } } },
    });
    if (!group) throw new NotFoundException('Chat group not found');
    const hasAccess = await this.checkGroupAccess(group, actor);
    if (!hasAccess) throw new ForbiddenException('Không có quyền xem tin đã ghim');

    const items = await this.prisma.chatMessage.findMany({
      where: { groupId, pinnedAt: { not: null } },
      orderBy: { pinnedAt: 'desc' },
      select: {
        id: true,
        content: true,
        fileUrl: true,
        fileType: true,
        fileName: true,
        pinnedAt: true,
        createdAt: true,
        sender: {
          select: {
            id: true,
            userCode: true,
            profile: { select: { fullName: true, avatarUrl: true } },
          },
        },
      },
    });

    return { items };
  }

  async toggleMuteGroup(
    groupId: string,
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
    isMuted?: boolean,
  ) {
    const existing = await this.prisma.chatGroupMember.findUnique({
      where: { groupId_userId: { groupId, userId: actor.userId } },
    });
    const nextMuted = isMuted !== undefined ? Boolean(isMuted) : !existing?.isMuted;

    await this.prisma.chatGroupMember.upsert({
      where: { groupId_userId: { groupId, userId: actor.userId } },
      create: { groupId, userId: actor.userId, isMuted: nextMuted },
      update: { isMuted: nextMuted },
    });

    return { isMuted: nextMuted };
  }

  async getGroupMemberSettings(
    groupId: string,
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
  ) {
    const [member, pinnedCount] = await Promise.all([
      this.prisma.chatGroupMember.findUnique({
        where: { groupId_userId: { groupId, userId: actor.userId } },
        select: { isMuted: true },
      }),
      this.prisma.chatMessage.count({
        where: { groupId, pinnedAt: { not: null } },
      }),
    ]);

    return {
      isMuted: Boolean(member?.isMuted),
      pinnedCount,
    };
  }
}
