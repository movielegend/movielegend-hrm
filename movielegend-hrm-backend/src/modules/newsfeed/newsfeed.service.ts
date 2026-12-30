import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CreateNewsfeedPostDto, UpdateNewsfeedPostDto, CreateCommentDto, ApprovePostDto } from './dto/newsfeed.dto';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '@prisma/client';
import { DepartmentScopeService } from '../phase2-policy/department-scope.service';
import { RealtimeEventsService } from '../realtime/realtime-events.service';

@Injectable()
export class NewsfeedService {
  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
    private scope: DepartmentScopeService,
    private realtimeEvents: RealtimeEventsService,
  ) {}

  private async enrichAuthorsRegionInfo<T>(data: T): Promise<T> {
    const users: any[] = [];
    const collectUser = (u: any) => {
      if (u && typeof u === 'object' && Array.isArray(u.roles)) {
        users.push(u);
      }
    };
    const visitPost = (p: any) => {
      if (!p || typeof p !== 'object') return;
      collectUser(p.author);
      if (Array.isArray(p.comments)) {
        p.comments.forEach((c: any) => {
          collectUser(c.author);
          if (Array.isArray(c.replies)) {
            c.replies.forEach((r: any) => collectUser(r.author));
          }
        });
      }
      if (Array.isArray(p.likes)) {
        p.likes.forEach((l: any) => collectUser(l.user));
      }
    };

    if (Array.isArray(data)) {
      data.forEach(visitPost);
    } else if (data && typeof data === 'object') {
      if ('author' in data || 'comments' in data) {
        visitPost(data);
      }
    }

    const regionIds = Array.from(
      new Set(
        users.flatMap((u) =>
          (u.roles || [])
            .filter((r: any) => r?.scopeType === 'REGION' && r?.scopeId)
            .map((r: any) => String(r.scopeId)),
        ),
      ),
    );

    if (regionIds.length === 0) return data;

    const regions = await this.prisma.region.findMany({
      where: { id: { in: regionIds } },
      select: { id: true, name: true },
    });
    const regionMap = new Map(regions.map((rg) => [rg.id, rg.name]));

    for (const u of users) {
      for (const r of u.roles || []) {
        if (r?.scopeType === 'REGION' && r?.scopeId && regionMap.has(String(r.scopeId))) {
          r.regionName = regionMap.get(String(r.scopeId));
        }
      }
    }

    return data;
  }

  async createPost(user: AuthenticatedUser, dto: CreateNewsfeedPostDto) {
    let status: 'PENDING' | 'APPROVED' = 'PENDING';
    const isAdmin = user.permissions.includes('admin') || user.roles.includes('ADMIN') || user.roles.includes('SYSTEM_ADMIN') || user.roles.includes('HR');
    let isLeader = false;
    let departmentLeaderId: string | null = null;
    let actualDepartmentId = dto.departmentId;

    if (!isAdmin && !actualDepartmentId) {
      const userDept = await this.prisma.departmentMember.findFirst({
        where: { userId: user.userId, isPrimary: true },
        select: { departmentId: true }
      });
      if (userDept) {
        actualDepartmentId = userDept.departmentId;
      }
    }

    if (actualDepartmentId) {
      const department = await this.prisma.department.findUnique({
        where: { id: actualDepartmentId }
      });
      if (department) {
        departmentLeaderId = department.leaderUserId;
        if (department.leaderUserId === user.userId) {
          isLeader = true;
        }
      }
    }

    // Auto-approve if admin or if they are the leader of the department, or if company-wide and they are admin
    if (isAdmin || isLeader) {
      status = 'APPROVED';
    }

    const post = await this.prisma.newsfeedPost.create({
      data: {
        authorId: user.userId,
        content: dto.content,
        title: dto.title,
        departmentId: actualDepartmentId,
        images: dto.images,
        attachments: dto.attachments,
        status: status,
        approvedById: status === 'APPROVED' ? user.userId : null,
        approvedAt: status === 'APPROVED' ? new Date() : null,
      },
      include: {
        author: {
          select: { id: true, userCode: true, profile: { select: { fullName: true, avatarUrl: true } } }
        }
      }
    });

    if (status === 'PENDING' && departmentLeaderId) {
      // Realtime alert to leader
      this.realtimeEvents.emitToUser(departmentLeaderId, 'newsfeed:post_pending', post);
      // Send notification to leader
      const notifPayload = await this.prisma.$transaction(async (tx) => {
         return this.notificationsService.createForUsers(tx, [departmentLeaderId!], {
           type: NotificationType.NEWSFEED_POST_PENDING,
           title: 'Bài đăng mới cần duyệt',
           body: `${post.author.profile?.fullName || post.author.userCode} vừa đăng một bài viết mới trong phòng ban.`,
           metadata: { postId: post.id }
         });
      });
      if (notifPayload) this.notificationsService.emitCreated(notifPayload);
    } else if (status === 'APPROVED') {
      // Realtime alert to company
      this.realtimeEvents.emitToRoom('company', 'newsfeed:post_created', post);
      // Notify all users if post is auto-approved
      const activeUsers = await this.prisma.user.findMany({
        where: { isActive: true, deletedAt: null },
        select: { id: true }
      });
      if (activeUsers.length > 0) {
        const userIds = activeUsers.map(u => u.id).filter(id => id !== user.userId);
        if (userIds.length > 0) {
          const notifPayload = await this.prisma.$transaction(async (tx) => {
            return this.notificationsService.createForUsers(tx, userIds, {
              type: 'SYSTEM' as NotificationType,
              title: 'Bảng tin công ty',
              body: `Có một bài đăng mới: ${post.title}`,
              metadata: { postId: post.id }
            });
          });
          if (notifPayload) this.notificationsService.emitCreated(notifPayload);
        }
      }
    }

    return this.enrichAuthorsRegionInfo(post);
  }

  async getPosts(departmentId?: string) {
    const where = { status: 'APPROVED' as const };
      
    const posts = await this.prisma.newsfeedPost.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        author: {
          select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } }
        },
        _count: { select: { comments: true, likes: true } },
        likes: {
          select: { userId: true } // to know who liked
        }
      }
    });
    return this.enrichAuthorsRegionInfo(posts);
  }

  async getPendingPosts(user: AuthenticatedUser, departmentId?: string) {
    const visibleDepts = await this.scope.getVisibleDepartmentIds(user);
    const isGlobalAdmin = user.roles.includes('ADMIN') && visibleDepts === null;
    
    // If not admin, they can only see pending posts for departments they lead
    const leaderDepIds = await this.scope.getLedDepartmentIds(user);
    
    // Admin có quyền duyệt: Global Admin duyệt tất cả, Regional Admin duyệt trong phạm vi.
    // Leader duyệt trong phạm vi leaderDepIds.
    let allowedDepts = new Set<string>();
    
    if (visibleDepts !== null) {
      visibleDepts.forEach(d => allowedDepts.add(d));
    }
    leaderDepIds.forEach(d => allowedDepts.add(d));

    // Also support accounting leader
    const isAccountantLeader =
      user.roles.includes('ACCOUNTANT_LEAD') ||
      (this.scope.isAccountant(user) && (user.roles.includes('LEADER') || user.scopes.some(s => s.role === 'LEADER')));
    if (isAccountantLeader) {
      try {
        const member = await this.prisma.departmentMember.findFirst({
          where: { userId: user.userId, leftAt: null },
          select: { departmentId: true }
        });
        if (member?.departmentId) {
          allowedDepts.add(member.departmentId);
        }
      } catch {}
    }
    
    if (!isGlobalAdmin && allowedDepts.size === 0) {
      return [];
    }

    let depFilter: any = isGlobalAdmin ? undefined : { in: Array.from(allowedDepts) };
    if (departmentId) {
       if (!isGlobalAdmin && !allowedDepts.has(departmentId as string)) {
         throw new ForbiddenException('Bạn không có quyền duyệt bài viết của phòng ban này');
       }
       depFilter = departmentId;
    }

    const pendingPosts = await this.prisma.newsfeedPost.findMany({
      where: { 
        status: 'PENDING',
        departmentId: depFilter
      },
      orderBy: { createdAt: 'desc' },
      include: {
        author: {
          select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } }
        }
      }
    });
    return this.enrichAuthorsRegionInfo(pendingPosts);
  }

  async approvePost(id: string, user: AuthenticatedUser, dto: ApprovePostDto) {
    const post = await this.prisma.newsfeedPost.findUnique({ where: { id } });
    if (!post) throw new NotFoundException('Post not found');
    
    if (post.status !== 'PENDING') {
      throw new ForbiddenException(`Bài viết đã được ${post.status === 'APPROVED' ? 'duyệt' : 'từ chối'} trước đó`);
    }

    const visibleDepts = await this.scope.getVisibleDepartmentIds(user);
    const isGlobalAdmin = user.roles.includes('ADMIN') && visibleDepts === null;

    if (!isGlobalAdmin) {
      if (!post.departmentId) {
        throw new ForbiddenException('Chỉ admin toàn cầu mới được duyệt bài viết toàn công ty');
      }
      
      const leaderDepIds = await this.scope.getLedDepartmentIds(user);
      const isLeader = leaderDepIds.includes(post.departmentId);
      const isRegionalAdmin = visibleDepts && visibleDepts.includes(post.departmentId);
      
      let isAcctLeaderOfDept = false;
      if (!isLeader && !isRegionalAdmin) {
        const isAccountantLeader =
          user.roles.includes('ACCOUNTANT_LEAD') ||
          (this.scope.isAccountant(user) && (user.roles.includes('LEADER') || user.scopes.some(s => s.role === 'LEADER')));
        if (isAccountantLeader) {
          const member = await this.prisma.departmentMember.findFirst({
            where: { userId: user.userId, departmentId: post.departmentId, leftAt: null },
            select: { id: true }
          });
          if (member) isAcctLeaderOfDept = true;
        }
      }

      if (!isLeader && !isRegionalAdmin && !isAcctLeaderOfDept) {
        throw new ForbiddenException('Chỉ leader hoặc quản trị viên tương ứng mới được duyệt bài viết này');
      }
    }

    const updated = await this.prisma.newsfeedPost.update({
      where: { id },
      data: {
        status: dto.status,
        rejectionReason: dto.rejectionReason,
        approvedById: user.userId,
        approvedAt: new Date()
      },
      include: {
        author: {
          select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } }
        },
        _count: { select: { comments: true, likes: true } },
        likes: { select: { userId: true } }
      }
    });

    // Notify the author
    const notifPayload = await this.prisma.$transaction(async (tx) => {
      const type = dto.status === 'APPROVED' ? NotificationType.NEWSFEED_POST_APPROVED : NotificationType.NEWSFEED_POST_REJECTED;
      const title = dto.status === 'APPROVED' ? 'Bài đăng đã được duyệt' : 'Bài đăng bị từ chối';
      const body = dto.status === 'APPROVED' 
        ? 'Bài đăng của bạn đã được duyệt và hiển thị trên bảng tin.' 
        : `Bài đăng của bạn đã bị từ chối. ${dto.rejectionReason ? `Lý do: ${dto.rejectionReason}` : ''}`;
      
      return this.notificationsService.createForUsers(tx, [post.authorId], {
        type,
        title,
        body,
        metadata: { postId: post.id }
      });
    });
    if (notifPayload) this.notificationsService.emitCreated(notifPayload);

    if (dto.status === 'APPROVED') {
      this.realtimeEvents.emitToRoom('company', 'newsfeed:post_approved', updated);
      this.realtimeEvents.emitToUser(post.authorId, 'newsfeed:post_approved', updated);
      const activeUsers = await this.prisma.user.findMany({
        where: { isActive: true, deletedAt: null },
        select: { id: true }
      });
      const userIds = activeUsers.map(u => u.id).filter(id => id !== post.authorId && id !== user.userId);
      if (userIds.length > 0) {
        const broadCastPayload = await this.prisma.$transaction(async (tx) => {
          return this.notificationsService.createForUsers(tx, userIds, {
            type: 'SYSTEM' as NotificationType,
            title: 'Bảng tin công ty',
            body: `Có một bài đăng mới: ${post.title}`,
            metadata: { postId: post.id }
          });
        });
        if (broadCastPayload) this.notificationsService.emitCreated(broadCastPayload);
      }
    } else {
      this.realtimeEvents.emitToUser(post.authorId, 'newsfeed:post_rejected', updated);
    }

    return updated;
  }

  async getPostById(id: string) {
    const post = await this.prisma.newsfeedPost.findUnique({
      where: { id },
      include: {
        author: { select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } } },
        comments: {
          where: { parentId: null },
          include: {
            author: { select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } } },
            replies: {
              include: {
                author: { select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } } }
              },
              orderBy: { createdAt: 'asc' }
            }
          },
          orderBy: { createdAt: 'asc' }
        },
        likes: { 
          include: { 
            user: { select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } } } 
          } 
        },
        _count: { select: { comments: true, likes: true } }
      }
    });
    if (!post) throw new NotFoundException('Post not found');
    return this.enrichAuthorsRegionInfo(post);
  }

  async likePost(userId: string, postId: string) {
    const existing = await this.prisma.postLike.findUnique({
      where: { postId_userId: { postId, userId } }
    });
    
    let liked = false;
    if (existing) {
      await this.prisma.postLike.delete({ where: { id: existing.id } });
      liked = false;
    } else {
      await this.prisma.postLike.create({ data: { postId, userId } });
      liked = true;
    }

    // Phát tín hiệu Realtime tức thì cho toàn bộ người dùng đang online (0ms latency)
    this.realtimeEvents.emitToRoom('company', 'newsfeed:like_updated', { postId, userId, liked });

    // Xử lý gửi thông báo ngầm (background non-blocking)
    setImmediate(async () => {
      try {
        if (!liked) return;
        const post = await this.prisma.newsfeedPost.findUnique({
          where: { id: postId },
          select: { authorId: true, title: true }
        });
        const liker = await this.prisma.user.findUnique({
          where: { id: userId },
          include: { profile: true, roles: { include: { role: true } } }
        });
        
        if (post && post.authorId !== userId && liker) {
          const isAdmin = liker.roles?.some((r: any) => r.role?.code?.toUpperCase().includes('ADMIN'));
          const likerName = isAdmin ? 'Admin' : (liker.profile?.fullName || liker.userCode || 'Người dùng');

          const notifPayload = await this.prisma.$transaction(async (tx) => {
            return this.notificationsService.createForUsers(tx, [post.authorId], {
              type: 'SYSTEM' as any,
              title: 'Có người vừa thả tim bài viết của bạn',
              body: `${likerName} đã thích bài viết của bạn.`,
              metadata: { postId, action: 'LIKE' }
            });
          });
          if (notifPayload) this.notificationsService.emitCreated(notifPayload);
        }
      } catch (err) {
        console.error('[NewsfeedService] Background like notification error:', err);
      }
    });

    return { liked };
  }

  async addComment(userId: string, postId: string, dto: CreateCommentDto, actor?: AuthenticatedUser) {
    const comment = await this.prisma.postComment.create({
      data: {
        postId,
        authorId: userId,
        content: dto.content,
        parentId: dto.parentId || null
      },
      include: {
        author: { select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } } },
        replies: {
          include: {
            author: { select: { id: true, userCode: true, roles: { include: { role: true } }, profile: { select: { fullName: true, avatarUrl: true } } } }
          }
        }
      }
    });

    // Phát tín hiệu Realtime tức thì cho toàn bộ người dùng
    this.realtimeEvents.emitToRoom('company', 'newsfeed:comment_added', { postId, comment, parentId: dto.parentId });

    // Xử lý gửi thông báo ngầm
    setImmediate(async () => {
      try {
        const post = await this.prisma.newsfeedPost.findUnique({
          where: { id: postId },
          select: { authorId: true }
        });

        const actorRoles = (actor?.roles ?? comment.author?.roles?.map((r: any) => r.role?.code) ?? [])
          .filter(Boolean)
          .map((r: string) => r.toUpperCase());
        const isAdmin = actorRoles.some((r) => r.includes('ADMIN'));
        const isHr = actorRoles.some((r) => r === 'HR' || r.includes('HR'));
        const isLeader = actorRoles.some((r) => r.includes('LEADER'));

        const authorRolesList = Array.isArray(comment.author?.roles) ? comment.author.roles : [];
        const regionAdminRole = authorRolesList.find(
          (r: any) =>
            r?.role?.code?.toUpperCase().includes('ADMIN') &&
            r?.scopeType === 'REGION' &&
            r?.scopeId,
        );
        const isGlobalAdminRole = authorRolesList.some(
          (r: any) =>
            r?.role?.code?.toUpperCase().includes('ADMIN') &&
            (r?.role?.code?.toUpperCase() === 'SUPER_ADMIN' || r?.scopeType === 'GLOBAL' || !r?.scopeType),
        );

        const rawFullName = comment.author?.profile?.fullName?.trim();
        let commenterName = rawFullName || comment.author?.userCode || 'Người dùng';
        if (isGlobalAdminRole) {
          commenterName = rawFullName || 'Admin';
        } else if (regionAdminRole?.scopeId) {
          if (rawFullName && rawFullName.toLowerCase() !== 'admin') {
            commenterName = rawFullName;
          } else {
            const rg = await this.prisma.region.findUnique({
              where: { id: String(regionAdminRole.scopeId) },
              select: { name: true },
            });
            commenterName = rg?.name
              ? (/^admin\b/i.test(rg.name) ? rg.name : `Admin ${rg.name}`)
              : (rawFullName || 'Admin Miền');
          }
        } else if (isAdmin) {
          commenterName = rawFullName || 'Admin';
        }

        const snippet = `${dto.content.substring(0, 60)}${dto.content.length > 60 ? '...' : ''}`;

        // 1. Resolve @mention targets
        const mentionSet = new Set<string>(
          Array.isArray(dto.mentions) ? dto.mentions.filter((id) => id && id !== userId) : [],
        );

        if (dto.mentionAll && (isAdmin || isHr)) {
          const allActiveUsers = await this.prisma.user.findMany({
            where: { accountStatus: 'ACTIVE', id: { not: userId } },
            select: { id: true },
          });
          allActiveUsers.forEach((u) => mentionSet.add(u.id));
        } else if (dto.mentionDepartment && (isLeader || isAdmin || isHr) && actor) {
          const ledDeptIds = await this.scope.getLedDepartmentIds(actor);
          if (ledDeptIds.length > 0) {
            const deptMembers = await this.prisma.departmentMember.findMany({
              where: {
                departmentId: { in: ledDeptIds },
                leftAt: null,
                userId: { not: userId },
              },
              select: { userId: true },
            });
            deptMembers.forEach((m) => mentionSet.add(m.userId));
          }
        }

        const mentionTargetIds = Array.from(mentionSet);
        if (mentionTargetIds.length > 0) {
          const mentionNotif = await this.prisma.$transaction(async (tx) => {
            return this.notificationsService.createForUsers(tx, mentionTargetIds, {
              type: 'SYSTEM' as any,
              title: 'Bạn được nhắc đến trong bình luận',
              body: `${commenterName} đã nhắc đến bạn: "${snippet}"`,
              metadata: { postId, commentId: comment.id, action: 'MENTION_COMMENT' }
            });
          });
          if (mentionNotif) this.notificationsService.emitCreated(mentionNotif);
        }

        // 2. Notify post author if not already notified via mention
        if (post && post.authorId !== userId && !mentionSet.has(post.authorId) && comment.author) {
          const notifPayload = await this.prisma.$transaction(async (tx) => {
            return this.notificationsService.createForUsers(tx, [post.authorId], {
              type: 'SYSTEM' as any,
              title: 'Bình luận mới về bài viết của bạn',
              body: `${commenterName} đã bình luận: "${snippet}"`,
              metadata: { postId, action: 'COMMENT' }
            });
          });
          if (notifPayload) this.notificationsService.emitCreated(notifPayload);
        }
      } catch (err) {
        console.error('[NewsfeedService] Background comment notification error:', err);
      }
    });

    return comment;
  }

  async reactComment(userId: string, postId: string, commentId: string, emoji: string) {
    const comment = await this.prisma.postComment.findUnique({
      where: { id: commentId },
      select: { id: true, postId: true, reactions: true, authorId: true }
    });
    if (!comment) throw new NotFoundException('Bình luận không tồn tại');

    let currentReactions = (comment.reactions as Record<string, string>) || {};
    if (typeof currentReactions !== 'object' || currentReactions === null) {
      currentReactions = {};
    } else {
      currentReactions = { ...currentReactions };
    }

    if (currentReactions[userId] === emoji) {
      delete currentReactions[userId];
    } else {
      currentReactions[userId] = emoji;
    }

    await this.prisma.postComment.update({
      where: { id: commentId },
      data: {
        reactions: currentReactions
      }
    });

    // Realtime emit
    this.realtimeEvents.emitToRoom('company', 'newsfeed:comment_reacted', {
      postId,
      commentId,
      reactions: currentReactions
    });

    return { success: true, reactions: currentReactions };
  }

  async updatePost(id: string, user: AuthenticatedUser, dto: UpdateNewsfeedPostDto) {
    const post = await this.prisma.newsfeedPost.findUnique({ where: { id } });
    if (!post) throw new NotFoundException('Post not found');

    const isAdmin =
      user.permissions.includes('admin') ||
      user.roles.includes('ADMIN') ||
      user.roles.includes('SYSTEM_ADMIN') ||
      user.roles.includes('HR');
    const isAuthor = post.authorId === user.userId;

    if (!isAuthor && !isAdmin) {
      throw new ForbiddenException('Bạn không có quyền chỉnh sửa bài viết này');
    }

    let isLeader = false;
    let departmentLeaderId: string | null = null;
    if (post.departmentId) {
      const department = await this.prisma.department.findUnique({
        where: { id: post.departmentId },
        select: { leaderUserId: true },
      });
      if (department) {
        departmentLeaderId = department.leaderUserId;
        if (department.leaderUserId === user.userId) {
          isLeader = true;
        }
      }
    }

    const canAutoApprove = isAdmin || isLeader;
    const nextStatus = canAutoApprove ? 'APPROVED' : 'PENDING';

    const updated = await this.prisma.newsfeedPost.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.content !== undefined ? { content: dto.content } : {}),
        ...(dto.images !== undefined ? { images: dto.images } : {}),
        ...(dto.attachments !== undefined ? { attachments: dto.attachments } : {}),
        status: nextStatus,
        ...(nextStatus === 'PENDING'
          ? { rejectionReason: null }
          : { approvedById: user.userId, approvedAt: new Date(), rejectionReason: null }),
      },
      include: {
        author: {
          select: {
            id: true,
            userCode: true,
            roles: { include: { role: true } },
            profile: { select: { fullName: true, avatarUrl: true } },
          },
        },
        _count: { select: { comments: true, likes: true } },
        likes: {
          select: {
            userId: true,
            user: {
              select: {
                id: true,
                profile: { select: { fullName: true, avatarUrl: true } },
              },
            },
          },
        },
      },
    });

    this.realtimeEvents.emitToRoom('company', 'newsfeed:post_updated', updated);

    if (nextStatus === 'PENDING' && departmentLeaderId && departmentLeaderId !== user.userId) {
      this.realtimeEvents.emitToUser(departmentLeaderId, 'newsfeed:post_pending', updated);
      setImmediate(async () => {
        try {
          const notifPayload = await this.prisma.$transaction(async (tx) => {
            return this.notificationsService.createForUsers(tx, [departmentLeaderId!], {
              type: NotificationType.NEWSFEED_POST_PENDING,
              title: 'Bài đăng đã chỉnh sửa cần duyệt lại',
              body: `${updated.author?.profile?.fullName || updated.author?.userCode || 'Nhân viên'} vừa chỉnh sửa bài viết và đang chờ duyệt lại.`,
              metadata: { postId: updated.id },
            });
          });
          if (notifPayload) this.notificationsService.emitCreated(notifPayload);
        } catch (err) {
          console.error('[NewsfeedService] Background edit notification error:', err);
        }
      });
    }

    return updated;
  }

  async deletePost(id: string, currentUser?: AuthenticatedUser) {
    const post = await this.prisma.newsfeedPost.findUnique({ where: { id } });
    if (!post) throw new NotFoundException('Post not found');

    const deletedPost = await this.prisma.newsfeedPost.delete({ where: { id } });

    // Phát tín hiệu xóa bài Realtime
    this.realtimeEvents.emitToRoom('company', 'newsfeed:post_deleted', { postId: id });

    if (currentUser && post.authorId !== currentUser.userId) {
      setImmediate(async () => {
        try {
          const notifPayload = await this.prisma.$transaction(async (tx) => {
            return this.notificationsService.createForUsers(tx, [post.authorId], {
              type: 'SYSTEM' as any,
              title: 'Bài đăng bị thu hồi',
              body: `Bài đăng "${post.title || (post.content && post.content.length > 30 ? post.content.substring(0, 30) + '...' : post.content) || 'của bạn'}" đã bị quản trị viên thu hồi.`,
              metadata: { postId: post.id, action: 'DELETE' }
            });
          });
          if (notifPayload) this.notificationsService.emitCreated(notifPayload);
        } catch (err) {
          console.error('[NewsfeedService] Background delete notification error:', err);
        }
      });
    }

    return deletedPost;
  }
}

