import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMyChatGroups, fetchAllChatGroups, fetchChatMessages, sendChatMessage, createDirectChat, createCustomChat, markGroupAsRead, deleteChatMessage, reactChatMessage, fetchMessageReactionDetails, fetchMessageSeenDetails, deleteConversationApi, updateChatGroupApi, addGroupMembersApi, removeGroupMemberApi, updateGroupMemberRoleApi, transferGroupOwnershipApi, leaveChatGroupApi, fetchGroupMediaApi, searchGroupMessagesApi, togglePinMessageApi, fetchPinnedMessagesApi, toggleMuteGroupApi, fetchGroupSettingsApi, type SendMessagePayload } from '../api/chat.api';
import { chatKeys } from '../constants/queryKeys';

export function useChatGroups() {
  return useQuery({
    queryKey: chatKeys.groups(),
    queryFn: () => fetchMyChatGroups(),
    staleTime: 1000 * 5,
    refetchOnWindowFocus: true,
  });
}

export function useAllChatGroups() {
  return useQuery({
    queryKey: chatKeys.allGroups(),
    queryFn: () => fetchAllChatGroups(),
    staleTime: 1000 * 5,
    refetchOnWindowFocus: true,
  });
}

export function useChatMessages(groupId: string) {
  return useQuery({
    queryKey: chatKeys.messages(groupId),
    queryFn: () => fetchChatMessages(groupId),
    enabled: Boolean(groupId),
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
  });
}

import { useAuth } from '../providers/AuthProvider';

export function useSendMessage(groupId: string) {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (payload: SendMessagePayload) => sendChatMessage(groupId, payload),
    onMutate: async (payload: SendMessagePayload) => {
      await queryClient.cancelQueries({ queryKey: chatKeys.messages(groupId) });

      const previousMessages = queryClient.getQueryData(chatKeys.messages(groupId));
      const tempId = `temp-${Date.now()}-${Math.random()}`;

      const optimisticMsg = {
        id: tempId,
        _tempId: tempId,
        groupId,
        senderId: user?.id,
        replyToId: payload.replyToId,
        replyTo: payload.replyTo,
        content: payload.content,
        fileUrl: payload.fileUrl,
        fileType: payload.fileType,
        fileName: payload.fileName,
        mentions: payload.mentions ?? [],
        createdAt: new Date().toISOString(),
        _status: 'sending',
        _hasError: false,
        _payload: payload,
        sender: {
          id: user?.id,
          userCode: user?.userCode,
          profile: {
            fullName: (user as any)?.profile?.fullName || user?.userCode || 'Tôi',
            avatarUrl: (user as any)?.profile?.avatarUrl,
          },
        },
      };

      queryClient.setQueryData(chatKeys.messages(groupId), (old: any) => {
        if (!old) return { items: [optimisticMsg], pagination: {} };
        if (old.items && Array.isArray(old.items)) {
          return {
            ...old,
            items: [...old.items, optimisticMsg],
          };
        }
        if (Array.isArray(old)) return [...old, optimisticMsg];
        return { items: [optimisticMsg], pagination: {} };
      });

      const updateGroupListOptimistic = (old: any) => {
        if (!Array.isArray(old)) return old;
        const updated = old.map((g: any) => {
          if (g.id === groupId) {
            return {
              ...g,
              updatedAt: optimisticMsg.createdAt,
              latestMessage: optimisticMsg,
            };
          }
          return g;
        });
        return [...updated].sort((a: any, b: any) => {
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
      };
      queryClient.setQueryData(chatKeys.groups(), updateGroupListOptimistic);
      queryClient.setQueryData(chatKeys.allGroups(), updateGroupListOptimistic);

      return { previousMessages, tempId };
    },
    onError: (_err, payload, context: any) => {
      queryClient.setQueryData(chatKeys.messages(groupId), (old: any) => {
        if (!old) return old;
        const markFailed = (list: any[]) => {
          return list.map((m: any) => {
            if (m.id === context?.tempId || m._tempId === context?.tempId) {
              return { ...m, _hasError: true, _status: 'error', _payload: payload };
            }
            return m;
          });
        };
        if (old.items && Array.isArray(old.items)) {
          return { ...old, items: markFailed(old.items) };
        }
        if (Array.isArray(old)) return markFailed(old);
        return old;
      });
    },
    onSuccess: (serverMsg: any, _payload, context: any) => {
      queryClient.setQueryData(chatKeys.messages(groupId), (old: any) => {
        if (!old) return { items: [serverMsg], pagination: {} };
        const updateList = (list: any[]) => {
          const tempIdx = list.findIndex(m => m.id === context?.tempId || m._tempId === context?.tempId);
          if (tempIdx !== -1) {
            const copy = [...list];
            copy[tempIdx] = serverMsg;
            return copy.filter((m, idx) => m.id !== serverMsg.id || idx === tempIdx);
          }
          if (list.some(m => m.id === serverMsg.id)) return list;
          return [...list, serverMsg];
        };

        if (old.items && Array.isArray(old.items)) {
          return {
            ...old,
            items: updateList(old.items),
          };
        }
        if (Array.isArray(old)) return updateList(old);
        return { items: [serverMsg], pagination: {} };
      });

      const updateGroupListSuccess = (old: any) => {
        if (!Array.isArray(old)) return old;
        const updated = old.map((g: any) => {
          if (g.id === groupId) {
            return {
              ...g,
              updatedAt: serverMsg?.createdAt || new Date().toISOString(),
              latestMessage: serverMsg,
            };
          }
          return g;
        });
        return [...updated].sort((a: any, b: any) => {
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
      };
      queryClient.setQueryData(chatKeys.groups(), updateGroupListSuccess);
      queryClient.setQueryData(chatKeys.allGroups(), updateGroupListSuccess);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
      void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });
    },
  });
}

export function useCreateDirectChat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (targetUserId: string) => createDirectChat(targetUserId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
    },
  });
}

export function useCreateCustomChat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; memberIds: string[] }) => createCustomChat(data.name, data.memberIds),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
      void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });
    },
  });
}

export function useMarkGroupAsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (groupId: string) => markGroupAsRead(groupId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] }); // Notifications unread count might change
    }
  });
}

export function useDeleteMessage(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (messageId: string) => deleteChatMessage(groupId, messageId),
    onSuccess: (_res: any, messageId: string) => {
      queryClient.setQueryData(chatKeys.messages(groupId), (old: any) => {
        if (!old) return old;
        const markRecalled = (m: any) => {
          if (m.id === messageId || m._tempId === messageId) {
            return {
              ...m,
              content: 'Tin nhắn đã bị thu hồi',
              fileUrl: null,
              fileType: null,
              fileName: null,
            };
          }
          return m;
        };
        if (Array.isArray(old)) return old.map(markRecalled);
        if (old.items && Array.isArray(old.items)) {
          return { ...old, items: old.items.map(markRecalled) };
        }
        return old;
      });
      void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
    },
  });
}

export function useReactMessage(groupId: string) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: ({ messageId, emoji }: { messageId: string; emoji: string }) =>
      reactChatMessage(groupId, messageId, emoji),
    onMutate: async ({ messageId, emoji }) => {
      await queryClient.cancelQueries({ queryKey: chatKeys.messages(groupId) });
      const previousMessages = queryClient.getQueryData(chatKeys.messages(groupId));

      if (user?.id) {
        queryClient.setQueryData(chatKeys.messages(groupId), (old: any) => {
          if (!old) return old;
          const toggleReaction = (m: any) => {
            if (m.id === messageId || m._tempId === messageId) {
              const currentReactions = { ...(m.reactions || {}) };
              if (currentReactions[user.id] === emoji) {
                delete currentReactions[user.id];
              } else {
                currentReactions[user.id] = emoji;
              }
              return {
                ...m,
                reactions: currentReactions,
              };
            }
            return m;
          };
          if (Array.isArray(old)) return old.map(toggleReaction);
          if (old.items && Array.isArray(old.items)) {
            return { ...old, items: old.items.map(toggleReaction) };
          }
          return old;
        });
      }

      return { previousMessages };
    },
    onError: (_err, _vars, context: any) => {
      if (context?.previousMessages) {
        queryClient.setQueryData(chatKeys.messages(groupId), context.previousMessages);
      }
    },
    onSuccess: (res: any, { messageId }) => {
      if (res?.reactions) {
        queryClient.setQueryData(chatKeys.messages(groupId), (old: any) => {
          if (!old) return old;
          const update = (m: any) => {
            if (m.id === messageId || m._tempId === messageId) {
              return {
                ...m,
                reactions: res.reactions,
              };
            }
            return m;
          };
          if (Array.isArray(old)) return old.map(update);
          if (old.items && Array.isArray(old.items)) {
            return { ...old, items: old.items.map(update) };
          }
          return old;
        });
      }
    },
  });
}

export function useMessageReactionDetails(groupId: string, messageId: string, enabled: boolean = true) {
  return useQuery({
    queryKey: ['chat', 'messages', groupId, messageId, 'reactions'],
    queryFn: () => fetchMessageReactionDetails(groupId, messageId),
    enabled: Boolean(groupId && messageId && enabled),
    staleTime: 1000 * 30,
  });
}

export function useMessageSeenDetails(groupId: string, messageId: string, enabled: boolean = true) {
  return useQuery({
    queryKey: ['chat', 'messages', groupId, messageId, 'seen'],
    queryFn: () => fetchMessageSeenDetails(groupId, messageId),
    enabled: Boolean(groupId && messageId && enabled),
    staleTime: 1000 * 30,
  });
}

export function useGroupMembers(groupId: string, enabled: boolean = true) {
  return useQuery({
    queryKey: ['chat', 'groups', groupId, 'members'],
    queryFn: () => require('../api/chat.api').fetchGroupMembers(groupId),
    enabled: Boolean(groupId && enabled),
    staleTime: 1000 * 60 * 2,
    refetchOnWindowFocus: false,
  });
}

export function useDeleteConversation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (groupId: string) => deleteConversationApi(groupId),
    onMutate: async (groupId: string) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: chatKeys.groups() }),
        queryClient.cancelQueries({ queryKey: chatKeys.allGroups() }),
      ]);

      const prevGroups = queryClient.getQueryData<any[]>(chatKeys.groups());
      const prevAllGroups = queryClient.getQueryData<any[]>(chatKeys.allGroups());

      if (Array.isArray(prevGroups)) {
        queryClient.setQueryData(
          chatKeys.groups(),
          prevGroups.filter((g) => g.id !== groupId)
        );
      }

      if (Array.isArray(prevAllGroups)) {
        queryClient.setQueryData(
          chatKeys.allGroups(),
          prevAllGroups.filter((g) => g.id !== groupId)
        );
      }

      return { prevGroups, prevAllGroups };
    },
    onError: () => {
      // Do not revert the filter from the list so user doesn't experience flickering
    },
    onSettled: (_data, _error, groupId) => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
      void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });
      void queryClient.invalidateQueries({ queryKey: chatKeys.messages(groupId) });
    },
  });
}

export function useGroupSettings(groupId: string, enabled = true) {
  return useQuery({
    queryKey: ['chat', 'group-settings', groupId],
    queryFn: () => fetchGroupSettingsApi(groupId),
    enabled: Boolean(groupId) && enabled,
    staleTime: 1000 * 10,
  });
}

export function useGroupMedia(groupId: string, type?: 'IMAGE' | 'FILE' | 'LINK', enabled = true) {
  return useQuery({
    queryKey: ['chat', 'group-media', groupId, type ?? 'ALL'],
    queryFn: () => fetchGroupMediaApi(groupId, type),
    enabled: Boolean(groupId) && enabled,
    staleTime: 1000 * 15,
  });
}

export function usePinnedMessages(groupId: string, enabled = true) {
  return useQuery({
    queryKey: ['chat', 'group-pinned', groupId],
    queryFn: () => fetchPinnedMessagesApi(groupId),
    enabled: Boolean(groupId) && enabled,
    staleTime: 1000 * 15,
  });
}

export function useUpdateChatGroup(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      name?: string;
      avatarUrl?: string | null;
      themeKey?: string | null;
      backgroundUrl?: string | null;
    }) => updateChatGroupApi(groupId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
      void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });
    },
  });
}

export function useAddGroupMembers(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userIds: string[]) => addGroupMembersApi(groupId, userIds),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'groups', groupId, 'members'] });
      void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
      void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });
    },
  });
}

export function useRemoveGroupMember(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (memberId: string) => removeGroupMemberApi(groupId, memberId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'groups', groupId, 'members'] });
      void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
      void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });
    },
  });
}

export function useUpdateGroupMemberRole(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: 'ADMIN' | 'MEMBER' }) =>
      updateGroupMemberRoleApi(groupId, memberId, role),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'groups', groupId, 'members'] });
    },
  });
}

export function useTransferGroupOwnership(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (newOwnerId: string) => transferGroupOwnershipApi(groupId, newOwnerId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'groups', groupId, 'members'] });
    },
  });
}

export function useLeaveChatGroup(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (newAdminId?: string) => leaveChatGroupApi(groupId, newAdminId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
      void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });
    },
  });
}

export function useTogglePinMessage(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (messageId: string) => togglePinMessageApi(groupId, messageId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'group-pinned', groupId] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'group-settings', groupId] });
      void queryClient.invalidateQueries({ queryKey: chatKeys.messages(groupId) });
    },
  });
}

export function useToggleMuteGroup(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (isMuted?: boolean) => toggleMuteGroupApi(groupId, isMuted),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'group-settings', groupId] });
    },
  });
}

export { searchGroupMessagesApi };



