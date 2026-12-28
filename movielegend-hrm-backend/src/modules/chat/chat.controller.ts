import { Body, Controller, Get, Param, Patch, Post, Query, Delete } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ChatService } from './chat.service';
import { BirthdayAnnouncementService } from './birthday-announcement.service';
import { CreateChatMessageDto } from './dto/chat.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';

@ApiTags('chat')
@ApiBearerAuth()
@Controller('chat')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly birthdayService: BirthdayAnnouncementService,
  ) {}

  @ApiOperation({ summary: 'Lấy danh sách nhóm chat của tôi' })
  @Get('my-groups')
  getMyGroups(@CurrentUser() user: AuthenticatedUser) {
    return this.chatService.getMyGroups(user.userId);
  }

  @ApiOperation({ summary: 'Lấy danh sách thành viên trong nhóm chat' })
  @Get('groups/:groupId/members')
  getGroupMembers(
    @Param('groupId') groupId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.chatService.getGroupMembers(groupId, user);
  }

  @ApiOperation({ summary: 'Lấy tin nhắn trong nhóm chat' })
  @Get('groups/:groupId/messages')
  getMessages(
    @Param('groupId') groupId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('skip') skip?: number,
    @Query('take') take?: number
  ) {
    return this.chatService.getMessages(groupId, user, skip ? Number(skip) : 0, take ? Number(take) : 50);
  }

  @ApiOperation({ summary: 'Xóa lịch sử trò chuyện' })
  @Post('groups/:groupId/clear-history')
  clearHistory(
    @Param('groupId') groupId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.chatService.clearChatHistory(groupId, user.userId);
  }

  @ApiOperation({ summary: 'Xóa đoạn chat (ẩn khỏi danh sách và xóa lịch sử phía tôi)' })
  @Delete('groups/:groupId')
  deleteConversation(
    @Param('groupId') groupId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.chatService.clearChatHistory(groupId, user.userId);
  }

  // Not strictly needed if using websockets exclusively for sending,
  // but good for testing via REST.
  @ApiOperation({ summary: 'Gửi tin nhắn (REST fallback)' })
  @Post('groups/:groupId/messages')
  sendMessage(
    @Param('groupId') groupId: string,
    @Body() dto: CreateChatMessageDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.chatService.sendMessage(user, groupId, dto);
  }

  @ApiOperation({ summary: 'Lấy tất cả nhóm chat (Admin)' })
  @Roles('ADMIN', 'SUPER_ADMIN', 'SYSTEM_ADMIN')
  @Get('admin/groups')
  getAllGroups(
    @CurrentUser() user: AuthenticatedUser,
    @Query('search') search?: string
  ) {
    return this.chatService.getAllGroups(user, search);
  }

  @ApiOperation({ summary: 'Tạo chat 1-1' })
  @Post('direct')
  createDirectChat(
    @CurrentUser() user: AuthenticatedUser,
    @Body('targetUserId') targetUserId: string
  ) {
    return this.chatService.createDirectChat(user.userId, targetUserId);
  }

  @ApiOperation({ summary: 'Tạo nhóm chat tuỳ chỉnh' })
  @Post('custom')
  createCustomGroup(
    @CurrentUser() user: AuthenticatedUser,
    @Body('name') name: string,
    @Body('memberIds') memberIds: string[]
  ) {
    return this.chatService.createCustomGroup(user.userId, name, memberIds);
  }

  @ApiOperation({ summary: 'Đánh dấu đã đọc tin nhắn trong nhóm' })
  @Post('groups/:groupId/read')
  markGroupAsRead(
    @Param('groupId') groupId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.chatService.markGroupAsRead(groupId, user.userId);
  }

  @ApiOperation({ summary: 'Xóa nhóm chat vĩnh viễn (Admin/Owner)' })
  @Delete('groups/:groupId/permanent')
  deleteGroup(
    @Param('groupId') groupId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.chatService.deleteGroup(groupId, user);
  }

  @ApiOperation({ summary: 'Thu hồi tin nhắn' })
  @Delete('groups/:groupId/messages/:messageId')
  deleteMessage(
    @Param('groupId') groupId: string,
    @Param('messageId') messageId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.chatService.deleteMessage(groupId, messageId, user);
  }

  @ApiOperation({ summary: 'Thả cảm xúc tin nhắn' })
  @Post('groups/:groupId/messages/:messageId/react')
  reactMessage(
    @Param('groupId') groupId: string,
    @Param('messageId') messageId: string,
    @Body('emoji') emoji: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.chatService.reactToMessage(groupId, messageId, emoji, user);
  }

  @ApiOperation({ summary: 'Lấy chi tiết danh sách người thả cảm xúc' })
  @Get('groups/:groupId/messages/:messageId/reactions')
  getMessageReactions(
    @Param('groupId') groupId: string,
    @Param('messageId') messageId: string
  ) {
    return this.chatService.getMessageReactionDetails(groupId, messageId);
  }

  @ApiOperation({ summary: 'Lấy danh sách người đã xem tin nhắn' })
  @Get('groups/:groupId/messages/:messageId/seen-by')
  getMessageSeenBy(
    @Param('groupId') groupId: string,
    @Param('messageId') messageId: string
  ) {
    return this.chatService.getMessageSeenDetails(groupId, messageId);
  }

  @ApiOperation({ summary: 'Kích hoạt thông báo sinh nhật phòng ban thủ công (Admin)' })
  @Roles('ADMIN', 'SUPER_ADMIN', 'SYSTEM_ADMIN')
  @Post('trigger-birthday-announcements')
  triggerBirthdayAnnouncements(
    @Query('targetDate') targetDate?: string,
  ) {
    const date = targetDate ? new Date(targetDate) : undefined;
    return this.birthdayService.checkAndSendBirthdayAnnouncements(date);
  }

  @ApiOperation({ summary: 'Cập nhật tên, ảnh đại diện hoặc chủ đề nhóm chat' })
  @Patch('groups/:groupId')
  updateGroup(
    @Param('groupId') groupId: string,
    @Body()
    body: {
      name?: string;
      avatarUrl?: string | null;
      themeKey?: string | null;
      backgroundUrl?: string | null;
    },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chatService.updateGroup(groupId, body, user);
  }

  @ApiOperation({ summary: 'Thêm thành viên vào nhóm chat' })
  @Post('groups/:groupId/members')
  addGroupMembers(
    @Param('groupId') groupId: string,
    @Body('userIds') userIds: string[],
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chatService.addGroupMembers(groupId, userIds, user);
  }

  @ApiOperation({ summary: 'Xóa thành viên khỏi nhóm chat tùy chỉnh (chỉ quản trị viên nhóm)' })
  @Delete('groups/:groupId/members/:memberId')
  removeGroupMember(
    @Param('groupId') groupId: string,
    @Param('memberId') memberId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chatService.removeGroupMember(groupId, memberId, user);
  }

  @ApiOperation({ summary: 'Cấp hoặc gỡ quyền quản trị viên nhóm chat' })
  @Patch('groups/:groupId/members/:memberId/role')
  updateGroupMemberRole(
    @Param('groupId') groupId: string,
    @Param('memberId') memberId: string,
    @Body('role') role: 'ADMIN' | 'MEMBER',
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chatService.updateGroupMemberRole(groupId, memberId, role, user);
  }

  @ApiOperation({ summary: 'Chuyển quyền trưởng nhóm chat cho thành viên khác' })
  @Post('groups/:groupId/transfer-ownership')
  transferGroupOwnership(
    @Param('groupId') groupId: string,
    @Body('newOwnerId') newOwnerId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chatService.transferGroupOwnership(groupId, newOwnerId, user);
  }

  @ApiOperation({ summary: 'Rời khỏi nhóm chat tùy chỉnh' })
  @Post('groups/:groupId/leave')
  leaveGroup(
    @Param('groupId') groupId: string,
    @Body('newAdminId') newAdminId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chatService.leaveGroup(groupId, user, newAdminId);
  }

  @ApiOperation({ summary: 'Lấy danh sách ảnh, file, liên kết trong nhóm' })
  @Get('groups/:groupId/media')
  getGroupMedia(
    @Param('groupId') groupId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('type') type?: 'IMAGE' | 'FILE' | 'LINK',
  ) {
    return this.chatService.getGroupMedia(groupId, user, type);
  }

  @ApiOperation({ summary: 'Tìm kiếm tin nhắn trong nhóm' })
  @Get('groups/:groupId/messages/search')
  searchMessages(
    @Param('groupId') groupId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('q') q?: string,
  ) {
    return this.chatService.searchGroupMessages(groupId, user, q || '');
  }

  @ApiOperation({ summary: 'Ghim hoặc bỏ ghim tin nhắn' })
  @Post('groups/:groupId/messages/:messageId/pin')
  togglePinMessage(
    @Param('groupId') groupId: string,
    @Param('messageId') messageId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chatService.togglePinMessage(groupId, messageId, user);
  }

  @ApiOperation({ summary: 'Lấy danh sách tin nhắn đã ghim trong nhóm' })
  @Get('groups/:groupId/pinned')
  getPinnedMessages(
    @Param('groupId') groupId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chatService.getPinnedMessages(groupId, user);
  }

  @ApiOperation({ summary: 'Bật/tắt thông báo nhóm chat' })
  @Patch('groups/:groupId/mute')
  toggleMuteGroup(
    @Param('groupId') groupId: string,
    @Body('isMuted') isMuted: boolean | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chatService.toggleMuteGroup(groupId, user, isMuted);
  }

  @ApiOperation({ summary: 'Lấy trạng thái tắt thông báo và số tin đã ghim của nhóm' })
  @Get('groups/:groupId/settings')
  getGroupSettings(
    @Param('groupId') groupId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chatService.getGroupMemberSettings(groupId, user);
  }
}
