import { PropsWithChildren, createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {AppState, type AppStateStatus, Platform} from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { useQueryClient } from '@tanstack/react-query';
import type { Socket } from 'socket.io-client';
import { createHrmSocket } from '../api/socket';
import { queryKeys, chatKeys, newsfeedKeys } from '../constants/queryKeys';
import { useAuth } from './AuthProvider';
import { useActiveChat } from '../contexts/ActiveChatContext';
import type { CrossDepartmentSocketPayload, TaskSocketPayload } from '../types/socket.types';
import { CustomAlert } from '../components/CustomAlert';
import { updatePresenceItem } from '../features/presence/usePresence';
import { levelProjectsStore } from '../features/leveling/levelProjectsStore';

let Notifications: any = null;
if (Constants.executionEnvironment !== ExecutionEnvironment.StoreClient) {
  try {
    Notifications = require('expo-notifications');
  } catch (e) {
    // Ignore in environments without native notification support
  }
}

import {
  invalidateForAssetAssigned,
  invalidateForAssetReturnUpdated,
  invalidateForIncidentUpdated,
  invalidateForInventoryUpdated,
  invalidateForIssueUpdated,
  invalidateForStockUpdated,
  type AssetSocketPayload,
  type IncidentSocketPayload,
  type MaterialIssueSocketPayload,
  type WarehouseSocketPayload,
} from '../features/warehouses/warehouse-events';

interface SocketContextValue {
  isConnected: boolean;
  joinWarehouseRoom: (warehouseId: string) => void;
  joinChatRoom: (groupId: string) => void;
  getSocket: () => Socket | null;
}

const SocketContext = createContext<SocketContextValue>({ 
  isConnected: false, 
  joinWarehouseRoom: () => undefined,
  joinChatRoom: () => undefined,
  getSocket: () => null,
});

export function SocketProvider({ children }: PropsWithChildren) {
  const { isAuthenticated, user, logout } = useAuth();
  const queryClient = useQueryClient();
  const socketRef = useRef<Socket | null>(null);
  const joinedWarehouseIds = useRef<Set<string>>(new Set());
  const joinedChatGroupIds = useRef<Set<string>>(new Set());
  const [isConnected, setIsConnected] = useState(false);

  const { activeGroupId, showInAppChatNotification } = useActiveChat();
  const activeGroupIdRef = useRef<string | null>(null);
  const showInAppChatNotificationRef = useRef(showInAppChatNotification);

  useEffect(() => {
    activeGroupIdRef.current = activeGroupId;
  }, [activeGroupId]);

  useEffect(() => {
    showInAppChatNotificationRef.current = showInAppChatNotification;
  }, [showInAppChatNotification]);

  useEffect(() => {
    let disposed = false;
    let socket: Socket | null = null;

    async function connect() {
      if (!isAuthenticated || !user) return;
      socket = await createHrmSocket();
      if (disposed) {
        socket.disconnect();
        return;
      }
      socketRef.current = socket;
      socket.on('connect', () => {
        console.log('Socket connected successfully:', socket?.id);
        setIsConnected(true);
        if (joinedChatGroupIds.current.size > 0) {
          joinedChatGroupIds.current.forEach((gId) => {
            socket?.emit('chat:join', { groupId: gId });
            void queryClient.invalidateQueries({ queryKey: chatKeys.messages(gId) });
          });
        }
      });
      socket.on('disconnect', (reason) => {
        console.log('Socket disconnected:', reason);
        setIsConnected(false);
      });
      socket.on('connect_error', (error) => {
        console.log('Socket connect error (auto-reconnecting):', error.message);
        setIsConnected(false);
      });
      socket.on('task:assigned', (payload: TaskSocketPayload) => invalidateTaskEvent(queryClient, payload));
      socket.on('task:updated', (payload: TaskSocketPayload) => invalidateTaskEvent(queryClient, payload));
      socket.on('task:commented', (payload: TaskSocketPayload) => invalidateTaskEvent(queryClient, payload));
      socket.on('task:submitted', (payload: TaskSocketPayload) => invalidateTaskEvent(queryClient, payload));
      socket.on('task:reviewed', (payload: TaskSocketPayload) => invalidateTaskEvent(queryClient, payload));
      socket.on('notification.created', (payload?: any) => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
        void queryClient.invalidateQueries({ queryKey: queryKeys.notificationUnreadCount() });

        const requestId = payload?.metadata?.requestId;
        if (requestId) {
          void queryClient.invalidateQueries({ queryKey: ['employee-requests'] });
          void queryClient.invalidateQueries({ queryKey: ['employee-request', requestId] });
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
        }

        const isChat = payload?.type === 'CHAT_MESSAGE' || payload?.metadata?.groupId;
        const chatGroupId = payload?.metadata?.groupId;

        if (isChat) {
          void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
          void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });

          // 1. Messenger standard: If user is actively viewing this chat room, suppress notification completely
          if (chatGroupId && activeGroupIdRef.current === chatGroupId) {
            return;
          }

          // 2. If app is in foreground and user is on another screen, show smooth Messenger In-App Banner
          if (AppState.currentState === 'active' && chatGroupId) {
            showInAppChatNotificationRef.current({
              id: payload.id || String(Date.now()),
              groupId: chatGroupId,
              title: payload.title || 'Tin nhắn mới',
              body: payload.body || '',
              senderName: payload.metadata?.senderName,
              senderAvatarUrl: payload.metadata?.senderAvatarUrl,
              groupName: payload.metadata?.groupName,
              groupType: payload.metadata?.groupType,
            });
            return;
          }
        }

        // Remote push notification is already dispatched by the backend via Firebase/Expo Push.
        // We do not schedule a local notification here to avoid duplicate notifications on the device.
      });
      const updateGroupDataOptimistic = (groupId: string, latestMsg?: any) => {
        const updateList = (old: any) => {
          if (!Array.isArray(old)) return old;
          const isMine = latestMsg?.senderId === user?.id || latestMsg?.sender?.id === user?.id;
          const updated = old.map((g: any) => {
            if (g.id === groupId) {
              return {
                ...g,
                updatedAt: latestMsg?.createdAt || new Date().toISOString(),
                latestMessage: latestMsg || g.latestMessage,
                unreadCount: isMine ? (g.unreadCount || 0) : ((g.unreadCount || 0) + 1),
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
        queryClient.setQueryData(chatKeys.groups(), updateList);
        queryClient.setQueryData(chatKeys.allGroups(), updateList);
      };

      socket.on('chat:group_updated', (data: any) => {
        if (data?.groupId) {
          updateGroupDataOptimistic(data.groupId, data.latestMessage);
        }
        void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });
      });

      socket.on('chat:conversation_deleted', (data: any) => {
        if (data?.groupId) {
          queryClient.setQueryData(chatKeys.groups(), (old: any) => {
            if (!Array.isArray(old)) return old;
            return old.filter((g: any) => g.id !== data.groupId);
          });
          void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
          void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });
          void queryClient.invalidateQueries({ queryKey: chatKeys.messages(data.groupId) });
        }
      });
      socket.on('chat:message', (message: any) => {
        if (message?.groupId && message?.id) {
          updateGroupDataOptimistic(message.groupId, message);
          queryClient.setQueryData(chatKeys.messages(message.groupId), (old: any) => {
            if (!old) return { items: [message], pagination: {} };
            const updateList = (list: any[]) => {
              if (list.some((m: any) => m.id === message.id)) {
                return list;
              }
              const tempIdx = list.findIndex((m: any) =>
                m._tempId &&
                m.senderId === message.senderId &&
                (
                  (message.fileUrl && m.fileUrl === message.fileUrl) ||
                  (message.content && m.content === message.content) ||
                  (Date.now() - new Date(m.createdAt || 0).getTime() < 20000)
                )
              );
              if (tempIdx !== -1) {
                const copy = [...list];
                copy[tempIdx] = message;
                return copy;
              }
              return [...list, message];
            };

            if (old.items && Array.isArray(old.items)) {
              return {
                ...old,
                items: updateList(old.items),
              };
            }
            if (Array.isArray(old)) return updateList(old);
            return { items: [message], pagination: {} };
          });
        }
        void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.allGroups() });
      });

      socket.on('chat:message_recalled', (data: { groupId: string; messageId: string; message?: any }) => {
        if (data?.groupId && data?.messageId) {
          queryClient.setQueryData(chatKeys.messages(data.groupId), (old: any) => {
            if (!old) return old;
            const markRecalled = (m: any) => {
              if (m.id === data.messageId || m._tempId === data.messageId) {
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
            if (old.items && Array.isArray(old.items)) {
              return { ...old, items: old.items.map(markRecalled) };
            }
            if (Array.isArray(old)) return old.map(markRecalled);
            return old;
          });
          void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
        }
      });

      socket.on('chat:message_reacted', (data: { groupId: string; messageId: string; reactions: any }) => {
        if (data?.groupId && data?.messageId) {
          queryClient.setQueryData(chatKeys.messages(data.groupId), (old: any) => {
            if (!old) return old;
            const updateReaction = (m: any) => {
              if (m.id === data.messageId || m._tempId === data.messageId) {
                return {
                  ...m,
                  reactions: data.reactions,
                };
              }
              return m;
            };
            if (old.items && Array.isArray(old.items)) {
              return { ...old, items: old.items.map(updateReaction) };
            }
            if (Array.isArray(old)) return old.map(updateReaction);
            return old;
          });
        }
      });

      socket.on('newsfeed:like_updated', (data: { postId: string; userId: string; liked: boolean }) => {
        const updatePostLike = (post: any) => {
          if (!post || post.id !== data.postId) return post;
          const currentLikes = post.likes || [];
          const hasLiked = currentLikes.some((l: any) => l.userId === data.userId);
          let newLikes = currentLikes;
          if (data.liked && !hasLiked) {
            newLikes = [...currentLikes, { userId: data.userId, postId: data.postId }];
          } else if (!data.liked && hasLiked) {
            newLikes = currentLikes.filter((l: any) => l.userId !== data.userId);
          }
          return {
            ...post,
            likes: newLikes,
            _count: {
              ...post._count,
              likes: newLikes.length,
            },
          };
        };

        queryClient.setQueriesData({ queryKey: newsfeedKeys.all }, (old: any) => {
          if (!old) return old;
          if (Array.isArray(old)) return old.map(updatePostLike);
          if (old.items && Array.isArray(old.items)) {
            return { ...old, items: old.items.map(updatePostLike) };
          }
          return old;
        });
        queryClient.setQueryData(['newsfeed', data.postId], (old: any) => updatePostLike(old));
      });

      socket.on('newsfeed:comment_added', (data: { postId: string; comment: any }) => {
        const updatePostComment = (post: any) => {
          if (!post || post.id !== data.postId) return post;
          const comments = post.comments || [];
          if (comments.some((c: any) => c.id === data.comment.id)) return post;
          return {
            ...post,
            comments: [data.comment, ...comments],
            _count: {
              ...post._count,
              comments: (post._count?.comments ?? comments.length) + 1,
            },
          };
        };

        queryClient.setQueriesData({ queryKey: newsfeedKeys.all }, (old: any) => {
          if (!old) return old;
          if (Array.isArray(old)) return old.map(updatePostComment);
          if (old.items && Array.isArray(old.items)) {
            return { ...old, items: old.items.map(updatePostComment) };
          }
          return old;
        });
        queryClient.setQueryData(['newsfeed', data.postId], (old: any) => updatePostComment(old));
      });

      socket.on('newsfeed:post_created', (newPost: any) => {
        queryClient.setQueriesData({ queryKey: newsfeedKeys.all }, (old: any) => {
          if (!old) return old;
          if (Array.isArray(old)) {
            if (old.some((p: any) => p.id === newPost.id)) return old;
            return [newPost, ...old];
          }
          if (old.items && Array.isArray(old.items)) {
            if (old.items.some((p: any) => p.id === newPost.id)) return old;
            return { ...old, items: [newPost, ...old.items] };
          }
          return old;
        });
      });

      socket.on('newsfeed:post_deleted', (data: { postId: string }) => {
        queryClient.setQueriesData({ queryKey: newsfeedKeys.all }, (old: any) => {
          if (!old) return old;
          if (Array.isArray(old)) return old.filter((p: any) => p.id !== data.postId);
          if (old.items && Array.isArray(old.items)) {
            return { ...old, items: old.items.filter((p: any) => p.id !== data.postId) };
          }
          return old;
        });
      });
      socket.on('cross-department:updated', (payload: CrossDepartmentSocketPayload | any) => {
        void queryClient.invalidateQueries({ queryKey: ['cross-department-requests'] });
        const reqId = payload?.id || payload?.requestId;
        if (reqId) void queryClient.invalidateQueries({ queryKey: queryKeys.crossDepartmentRequest(reqId) });
      });
      socket.on('department:updated', (payload: any) => {
        void queryClient.invalidateQueries({ queryKey: ['departments'] });
        if (payload?.departmentId) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.department(payload.departmentId) });
        }
      });
      socket.on('warehouse:stock-updated', (payload: WarehouseSocketPayload) => invalidateForStockUpdated(queryClient, payload));
      socket.on('material:issue-updated', (payload: MaterialIssueSocketPayload) => invalidateForIssueUpdated(queryClient, payload));
      socket.on('inventory:updated', (payload: WarehouseSocketPayload) => invalidateForInventoryUpdated(queryClient, payload));
      socket.on('asset:assigned', (payload: AssetSocketPayload) => invalidateForAssetAssigned(queryClient, payload));
      socket.on('asset:return-updated', (payload: AssetSocketPayload) => invalidateForAssetReturnUpdated(queryClient, payload));
      socket.on('asset:incident-updated', (payload: IncidentSocketPayload) => invalidateForIncidentUpdated(queryClient, payload));
      socket.on('task:extension_requested', (payload: any) => {
        void queryClient.invalidateQueries({ queryKey: ['tasks'] });
        void queryClient.invalidateQueries({ queryKey: ['task-extensions'] });
        if (payload?.taskId) void queryClient.invalidateQueries({ queryKey: queryKeys.task(payload.taskId) });
      });
      socket.on('task:extension_decided', (payload: any) => {
        void queryClient.invalidateQueries({ queryKey: ['tasks'] });
        void queryClient.invalidateQueries({ queryKey: ['task-extensions'] });
        if (payload?.taskId) void queryClient.invalidateQueries({ queryKey: queryKeys.task(payload.taskId) });
      });

      socket.on('shift:created', () => {
        void queryClient.invalidateQueries({ queryKey: ['shifts'] });
      });
      socket.on('shift:updated', () => {
        void queryClient.invalidateQueries({ queryKey: ['shifts'] });
      });
      socket.on('shift:deleted', () => {
        void queryClient.invalidateQueries({ queryKey: ['shifts'] });
      });

      socket.on('auth:force_logout', (payload: any) => {
        CustomAlert.alert('Đăng xuất', 'Tài khoản của bạn vừa đăng nhập ở thiết bị khác.');
        logout();
      });

      socket.on('presence:update', (payload: { userId: string; isOnline: boolean; lastActiveAt?: string | null }) => {
        if (payload?.userId) {
          updatePresenceItem(payload.userId, payload.isOnline, payload.lastActiveAt);
        }
      });

      // Level & Department Projects realtime events
      const refreshLevelProjects = () => {
        void levelProjectsStore.fetchFromApi();
        void queryClient.invalidateQueries({ queryKey: ['level-projects'] });
        void queryClient.invalidateQueries({ queryKey: ['level-configs'] });
      };

      socket.on('level:config:updated', refreshLevelProjects);
      socket.on('level:dept_config:updated', refreshLevelProjects);
      socket.on('level:subtask_assigned', refreshLevelProjects);
      socket.on('level:subtask_submitted', refreshLevelProjects);
      socket.on('level:subtask_reviewed', refreshLevelProjects);
      socket.on('level:project_submitted_to_admin', refreshLevelProjects);
      socket.on('level:project_admin_reviewed', refreshLevelProjects);

      socket.connect();
    }

    void connect();
    return () => {
      disposed = true;
      setIsConnected(false);
      socket?.removeAllListeners();
      socket?.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
      joinedWarehouseIds.current.clear();
      joinedChatGroupIds.current.clear();
    };
  }, [isAuthenticated, queryClient, user]);

  useEffect(() => {
    function refreshOnForeground(nextState: AppStateStatus) {
      if (nextState !== 'active' || !isAuthenticated) return;
      socketRef.current?.emit('presence:heartbeat');
      void queryClient.invalidateQueries({ queryKey: ['tasks', 'me'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.notificationUnreadCount() });
    }
    const subscription = AppState.addEventListener('change', refreshOnForeground);
    return () => subscription.remove();
  }, [isAuthenticated, queryClient]);

  const value = useMemo(
    () => ({
      isConnected,
      joinWarehouseRoom: (warehouseId: string) => {
        if (!warehouseId || joinedWarehouseIds.current.has(warehouseId)) return;
        joinedWarehouseIds.current.add(warehouseId);
        socketRef.current?.emit('warehouse:join', { warehouseId });
      },
      joinChatRoom: (groupId: string) => {
        if (!groupId || joinedChatGroupIds.current.has(groupId)) return;
        joinedChatGroupIds.current.add(groupId);
        socketRef.current?.emit('chat:join', { groupId });
      },
      getSocket: () => socketRef.current,
    }),
    [isConnected],
  );
  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocketStatus(): SocketContextValue {
  return useContext(SocketContext);
}

function invalidateTaskEvent(queryClient: ReturnType<typeof useQueryClient>, payload: TaskSocketPayload): void {
  void queryClient.invalidateQueries({ queryKey: ['tasks'] });
  if (payload.taskId) void queryClient.invalidateQueries({ queryKey: queryKeys.task(payload.taskId) });
}
