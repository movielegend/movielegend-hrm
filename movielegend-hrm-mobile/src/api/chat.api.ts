import { apiClient, unwrapData } from './client';
import type { ApiResponse } from '../types/api.types';

export interface ChatGroup {
  id: string;
  name: string;
  departmentId: string | null;
  taskId: string | null;
  type: 'DEPARTMENT' | 'TASK' | 'DIRECT' | 'CUSTOM';
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  groupId: string;
  senderId: string;
  replyToId?: string | null;
  replyTo?: {
    id: string;
    content?: string | null;
    fileUrl?: string | null;
    fileType?: string | null;
    fileName?: string | null;
    sender?: {
      id: string;
      userCode?: string;
      profile?: {
        fullName?: string;
        avatarUrl?: string;
      };
    };
  } | null;
  content?: string;
  fileUrl?: string;
  fileType?: string;
  fileName?: string;
  mentions?: string[];
  reactions?: Record<string, string>;
  createdAt: string;
  sender?: {
    id: string;
    userCode?: string;
    profile?: {
      fullName: string;
      avatarUrl?: string;
    };
  };
}

export async function fetchMyChatGroups() {
  const response = await apiClient.get<ApiResponse<ChatGroup[]>>('/chat/my-groups');
  return unwrapData(response);
}

export async function fetchAllChatGroups(search?: string) {
  const response = await apiClient.get<ApiResponse<ChatGroup[]>>('/chat/admin/groups', {
    params: { search }
  });
  return unwrapData(response);
}

export async function fetchChatMessages(groupId: string, params?: { page?: number; limit?: number }) {
  const response = await apiClient.get<ApiResponse<{ items: ChatMessage[]; pagination: any }>>(`/chat/groups/${groupId}/messages`, {
    params,
  });
  return unwrapData(response);
}

export interface SendMessagePayload {
  content?: string;
  fileUrl?: string;
  fileType?: string;
  fileName?: string;
  mentions?: string[];
  replyToId?: string;
  replyTo?: any;
}

export async function sendChatMessage(groupId: string, payload: SendMessagePayload) {
  const { replyTo, ...body } = payload;
  const response = await apiClient.post<ApiResponse<ChatMessage>>(`/chat/groups/${groupId}/messages`, body);
  return unwrapData(response);
}

export async function createDirectChat(targetUserId: string) {
  const response = await apiClient.post<ApiResponse<ChatGroup>>('/chat/direct', { targetUserId });
  return unwrapData(response);
}

export async function createCustomChat(name: string, memberIds: string[]) {
  const response = await apiClient.post<ApiResponse<ChatGroup>>('/chat/custom', { name, memberIds });
  return unwrapData(response);
}

export async function markGroupAsRead(groupId: string) {
  const response = await apiClient.post<ApiResponse<any>>(`/chat/groups/${groupId}/read`);
  return unwrapData(response);
}

export async function clearChatHistory(groupId: string) {
  const response = await apiClient.post<ApiResponse<any>>(`/chat/groups/${groupId}/clear-history`);
  return unwrapData(response);
}

export async function deleteChatMessage(groupId: string, messageId: string) {
  const response = await apiClient.delete<ApiResponse<any>>(`/chat/groups/${groupId}/messages/${messageId}`);
  return unwrapData(response);
}

export async function reactChatMessage(groupId: string, messageId: string, emoji: string) {
  const response = await apiClient.post<ApiResponse<any>>(`/chat/groups/${groupId}/messages/${messageId}/react`, { emoji });
  return unwrapData(response);
}

export interface MessageReactionUser {
  user: {
    id: string;
    userCode: string;
    fullName: string;
    avatarUrl?: string;
  };
  emoji: string;
}

export async function fetchMessageReactionDetails(groupId: string, messageId: string) {
  const response = await apiClient.get<ApiResponse<MessageReactionUser[]>>(`/chat/groups/${groupId}/messages/${messageId}/reactions`);
  return unwrapData(response);
}

export interface MessageSeenUser {
  user: {
    id: string;
    userCode: string;
    fullName: string;
    avatarUrl?: string;
  };
  readAt?: string;
}

export async function fetchMessageSeenDetails(groupId: string, messageId: string) {
  const response = await apiClient.get<ApiResponse<MessageSeenUser[]>>(`/chat/groups/${groupId}/messages/${messageId}/seen-by`);
  return unwrapData(response);
}

export interface ChatGroupMemberSummary {
  id: string;
  userId: string;
  userCode: string;
  fullName: string;
  avatarUrl?: string | null;
  user?: any;
}

export async function fetchGroupMembers(groupId: string) {
  const response = await apiClient.get<ApiResponse<ChatGroupMemberSummary[]>>(`/chat/groups/${groupId}/members`);
  return unwrapData(response);
}

export async function deleteConversationApi(groupId: string) {
  try {
    const response = await apiClient.delete<ApiResponse<{ success: boolean }>>(`/chat/groups/${groupId}`);
    return unwrapData(response);
  } catch (err) {
    try {
      const fallbackResponse = await apiClient.post<ApiResponse<{ success: boolean }>>(`/chat/groups/${groupId}/clear-history`);
      return unwrapData(fallbackResponse);
    } catch {
      throw err;
    }
  }
}

export async function updateChatGroupApi(
  groupId: string,
  body: {
    name?: string;
    avatarUrl?: string | null;
    themeKey?: string | null;
    backgroundUrl?: string | null;
  },
) {
  const response = await apiClient.patch<ApiResponse<ChatGroup>>(`/chat/groups/${groupId}`, body);
  return unwrapData(response);
}

export async function addGroupMembersApi(groupId: string, userIds: string[]) {
  const response = await apiClient.post<ApiResponse<{ success: boolean; addedCount: number }>>(
    `/chat/groups/${groupId}/members`,
    { userIds },
  );
  return unwrapData(response);
}

export async function removeGroupMemberApi(groupId: string, memberId: string) {
  const response = await apiClient.delete<ApiResponse<{ success: boolean }>>(
    `/chat/groups/${groupId}/members/${memberId}`,
  );
  return unwrapData(response);
}

export async function updateGroupMemberRoleApi(
  groupId: string,
  memberId: string,
  role: 'ADMIN' | 'MEMBER',
) {
  const response = await apiClient.patch<ApiResponse<{ success: boolean; userId: string; role: 'ADMIN' | 'MEMBER' }>>(
    `/chat/groups/${groupId}/members/${memberId}/role`,
    { role },
  );
  return unwrapData(response);
}

export async function transferGroupOwnershipApi(groupId: string, newOwnerId: string) {
  const response = await apiClient.post<ApiResponse<{ success: boolean; newOwnerId: string }>>(
    `/chat/groups/${groupId}/transfer-ownership`,
    { newOwnerId },
  );
  return unwrapData(response);
}

export async function leaveChatGroupApi(groupId: string, newAdminId?: string) {
  const response = await apiClient.post<ApiResponse<{ success: boolean }>>(
    `/chat/groups/${groupId}/leave`,
    newAdminId ? { newAdminId } : {},
  );
  return unwrapData(response);
}

export async function fetchGroupMediaApi(groupId: string, type?: 'IMAGE' | 'FILE' | 'LINK') {
  const response = await apiClient.get<ApiResponse<{ items: any[] }>>(
    `/chat/groups/${groupId}/media`,
    { params: type ? { type } : undefined },
  );
  return unwrapData(response);
}

export async function searchGroupMessagesApi(groupId: string, q: string) {
  const response = await apiClient.get<ApiResponse<{ items: any[] }>>(
    `/chat/groups/${groupId}/messages/search`,
    { params: { q } },
  );
  return unwrapData(response);
}

export async function togglePinMessageApi(groupId: string, messageId: string) {
  const response = await apiClient.post<ApiResponse<{ pinned: boolean; message: any }>>(
    `/chat/groups/${groupId}/messages/${messageId}/pin`,
  );
  return unwrapData(response);
}

export async function fetchPinnedMessagesApi(groupId: string) {
  const response = await apiClient.get<ApiResponse<{ items: any[] }>>(`/chat/groups/${groupId}/pinned`);
  return unwrapData(response);
}

export async function toggleMuteGroupApi(groupId: string, isMuted?: boolean) {
  const response = await apiClient.patch<ApiResponse<{ isMuted: boolean }>>(
    `/chat/groups/${groupId}/mute`,
    { isMuted },
  );
  return unwrapData(response);
}

export async function fetchGroupSettingsApi(groupId: string) {
  const response = await apiClient.get<ApiResponse<{ isMuted: boolean; pinnedCount: number }>>(
    `/chat/groups/${groupId}/settings`,
  );
  return unwrapData(response);
}


