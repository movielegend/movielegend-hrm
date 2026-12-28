import { Body, Controller, Get, Param, Post, Delete, Query, UseGuards, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NewsfeedService } from './newsfeed.service';
import { CreateNewsfeedPostDto, UpdateNewsfeedPostDto, CreateCommentDto, ApprovePostDto, ReactCommentDto } from './dto/newsfeed.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { Permissions } from '../../common/decorators/permissions.decorator';

@ApiTags('newsfeed')
@ApiBearerAuth()
@UseGuards(PermissionsGuard)
@Controller('newsfeed')
export class NewsfeedController {
  constructor(private readonly newsfeedService: NewsfeedService) {}

  @ApiOperation({ summary: 'Tạo bài đăng mới' })
  @Post()
  createPost(@Body() dto: CreateNewsfeedPostDto, @CurrentUser() user: AuthenticatedUser) {
    return this.newsfeedService.createPost(user, dto);
  }

  @ApiOperation({ summary: 'Lấy danh sách bài đăng chờ duyệt' })
  @Get('pending')
  getPendingPosts(@CurrentUser() user: AuthenticatedUser, @Query('departmentId') departmentId?: string) {
    return this.newsfeedService.getPendingPosts(user, departmentId);
  }

  @ApiOperation({ summary: 'Lấy danh sách bài đăng (toàn công ty hoặc theo phòng ban)' })
  @Get()
  getPosts(@Query('departmentId') departmentId?: string) {
    return this.newsfeedService.getPosts(departmentId);
  }

  @ApiOperation({ summary: 'Phê duyệt hoặc từ chối bài đăng' })
  @Patch(':id/approve')
  approvePost(@Param('id') id: string, @Body() dto: ApprovePostDto, @CurrentUser() user: AuthenticatedUser) {
    return this.newsfeedService.approvePost(id, user, dto);
  }

  @ApiOperation({ summary: 'Lấy chi tiết 1 bài đăng (kèm bình luận)' })
  @Get(':id')
  getPostById(@Param('id') id: string) {
    return this.newsfeedService.getPostById(id);
  }

  @ApiOperation({ summary: 'Thích / Bỏ thích bài đăng' })
  @Post(':id/like')
  likePost(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.newsfeedService.likePost(user.userId, id);
  }

  @ApiOperation({ summary: 'Bình luận vào bài đăng' })
  @Post(':id/comments')
  addComment(@Param('id') id: string, @Body() dto: CreateCommentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.newsfeedService.addComment(user.userId, id, dto, user);
  }

  @ApiOperation({ summary: 'Thả icon cảm xúc vào bình luận' })
  @Post(':id/comments/:commentId/react')
  reactComment(
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @Body() dto: ReactCommentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.newsfeedService.reactComment(user.userId, id, commentId, dto.emoji);
  }

  @ApiOperation({ summary: 'Chỉnh sửa bài đăng' })
  @Patch(':id')
  updatePost(@Param('id') id: string, @Body() dto: UpdateNewsfeedPostDto, @CurrentUser() user: AuthenticatedUser) {
    return this.newsfeedService.updatePost(id, user, dto);
  }

  @ApiOperation({ summary: 'Xóa bài đăng (Admin kiểm duyệt)' })
  @Permissions('user.manage') // Use an existing admin permission
  @Delete(':id')
  deletePost(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.newsfeedService.deletePost(id, user);
  }
}

