import { useRouter } from 'expo-router';
import { useRef, useState, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAppAlert } from '../../contexts/AlertContext';
import { useActiveChat } from '../../contexts/ActiveChatContext';
import { useTabBarScroll } from '../../components/navigation/tabBarVisibility';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  Image,
  ImageBackground,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Keyboard,
  Animated,
  RefreshControl,
  StatusBar,
  Dimensions,
  Linking,
} from 'react-native';
import { useSafeAreaInsets, SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { requestMediaLibraryPermissionWithFallback } from '../../utils/mediaPermissions';
import { MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import LottieView from 'lottie-react-native';
import ImageViewing from '../../components/ImageViewer/ImageViewer';
import { EmptyState } from '../../components/EmptyState';
import { PageHeader } from '../../components/PageHeader';
import { Screen } from '../../components/Screen';
import { StatusBadge } from '../../components/StatusBadge';
import { useAuth } from '../../providers/AuthProvider';
import { colors } from '../../theme/colors';
import { spacing } from '../../theme/spacing';
import { normalizeApiError } from '../../utils/api-error';
import { useChatGroups, useAllChatGroups, useChatMessages, useSendMessage, useMarkGroupAsRead, useDeleteMessage, useReactMessage, useMessageReactionDetails, useMessageSeenDetails, useGroupMembers, useCreateCustomChat, useDeleteConversation, usePinnedMessages, useTogglePinMessage } from '../../hooks/useChat';
import { GroupInfoModal } from './GroupInfoModal';
import { useScopedEmployees } from '../../hooks/useEmployees';
import { usePublicDepartments } from '../../hooks/useDepartments';
import { uploadFile } from '../../api/uploads.api';
import { createDirectChat, sendChatMessage, toggleMuteGroupApi } from '../../api/chat.api';
import { SwipeableChatRow } from './SwipeableChatRow';
import { assertSocketUrl } from '../../constants/env';
import { chatKeys } from '../../constants/queryKeys';
import { CustomAlert } from '../../components/CustomAlert';
import Toast from 'react-native-toast-message';
import { useSocketStatus } from '../../providers/SocketProvider';
import { useVoiceCall } from '../voice-call/VoiceCallProvider';
import * as Clipboard from 'expo-clipboard';
import { downloadAndSaveImage } from '../../utils/file-download';
import { ChatWatermark } from '../../components/ChatWatermark';
import { SafeAudio, isAudioAvailable } from '../../utils/safe-audio';
import { VoiceMessageBubble } from './VoiceMessageBubble';
import { useBatchPresence } from '../presence/usePresence';
import { LinearGradient } from 'expo-linear-gradient';
import { getChatTheme } from './chat-themes';

// ── Helpers ──

function resolveImageUrl(url?: string | null) {
  if (!url) return undefined;
  if (url.startsWith('http')) return url;
  return `${assertSocketUrl()}${url.startsWith('/') ? '' : '/'}${url}`;
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Vừa xong';
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  return `${days} ngày trước`;
}

function formatMessageTime(dateStr?: string | Date): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}


function getInitials(name: string): string {
  return name.split(' ').filter(Boolean).slice(-2).map(w => w[0]).join('').toUpperCase();
}

function getAvatarColor(name: string) {
  const bgColors = [
    { bg: '#E0F2FE', text: '#0369A1' }, // sky
    { bg: '#DCFCE7', text: '#15803D' }, // green
    { bg: '#FEF3C7', text: '#B45309' }, // amber
    { bg: '#F3E8FF', text: '#7E22CE' }, // purple
    { bg: '#FFE4E6', text: '#BE123C' }, // rose
    { bg: '#E0E7FF', text: '#4338CA' }, // indigo
    { bg: '#CCFBF1', text: '#0F766E' }, // teal
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return bgColors[Math.abs(hash) % bgColors.length];
}

function getShortDeptName(deptName?: string) {
  if (!deptName) return 'Leader';
  const clean = deptName.replace(/^Trưởng phòng\s*/i, '').trim();
  if (/hành chính nhân sự|nhân sự/i.test(clean)) return 'HCNS';
  if (/livestream|live/i.test(clean)) return 'Live';
  if (/kế toán/i.test(clean)) return 'Kế toán';
  if (/kinh doanh/i.test(clean)) return 'Kinh doanh';
  if (/marketing/i.test(clean)) return 'MKT';
  if (/cskh|chăm sóc/i.test(clean)) return 'CSKH';
  if (/phát triển thị trường/i.test(clean)) return 'PTTT';
  if (/it|dev|kỹ thuật/i.test(clean)) return 'Kỹ thuật';
  return clean.length > 10 ? clean.slice(0, 9) + '…' : clean;
}

// ── Mock Stickers ──

import axios from 'axios';

const GIPHY_API_KEY = process.env.EXPO_PUBLIC_GIPHY_API_KEY || 'Gc7131jiJuvI7IdN0HZ1D7nh0ow5BU6g';

const StickerPickerModal = ({ visible, onClose, onSelectSticker }: { visible: boolean, onClose: () => void, onSelectSticker: (url: string, type: string) => void }) => {
  const [giphyStickers, setGiphyStickers] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const searchTimeout = useRef<NodeJS.Timeout | null>(null);

  const fetchGiphyStickers = async (query = '') => {
    setLoading(true);
    try {
      const endpoint = query
        ? `https://api.giphy.com/v1/stickers/search?api_key=${GIPHY_API_KEY}&q=${encodeURIComponent(query)}&limit=30`
        : `https://api.giphy.com/v1/stickers/trending?api_key=${GIPHY_API_KEY}&limit=30`;
      const response = await axios.get(endpoint);
      if (response.data?.data) {
        setGiphyStickers(response.data.data);
      }
    } catch (e) {
      console.error('Giphy Fetch Error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (visible && giphyStickers.length === 0) {
      fetchGiphyStickers();
    }
  }, [visible]);

  useEffect(() => {
    return () => {
      if (searchTimeout.current) clearTimeout(searchTimeout.current);
    };
  }, []);

  const handleSearch = (text: string) => {
    setSearchQuery(text);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      fetchGiphyStickers(text);
    }, 500);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.3)' }}>
        <View style={{ backgroundColor: '#fff', height: '70%', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: 20 }}>
          {/* Header */}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: colors.text }}>Kho Nhãn dán GIPHY</Text>
            <TouchableOpacity onPress={onClose} style={{ padding: 4 }}>
              <MaterialCommunityIcons name="close" size={24} color={colors.muted} />
            </TouchableOpacity>
          </View>

          {/* Search Bar */}
          <View style={{ paddingHorizontal: 16, paddingBottom: 10 }}>
            <TextInput
              style={{ backgroundColor: '#F3F4F6', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, fontSize: 14, color: colors.text }}
              placeholder="Tìm nhãn dán Giphy (VD: Hello, Like, Happy...)"
              placeholderTextColor="#9CA3AF"
              value={searchQuery}
              onChangeText={handleSearch}
            />
          </View>

          {/* GIPHY Grid */}
          {loading && giphyStickers.length === 0 ? (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={{ fontSize: 13, color: colors.muted, marginTop: 8 }}>Đang tải nhãn dán GIPHY...</Text>
            </View>
          ) : (
            <FlatList
              data={giphyStickers}
              numColumns={3}
              keyExtractor={(item, index) => item.id || `giphy_${index}`}
              contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 8 }}
              ListEmptyComponent={
                <View style={{ flex: 1, padding: 30, alignItems: 'center' }}>
                  <Text style={{ color: colors.muted, fontSize: 14 }}>Không tìm thấy nhãn dán GIPHY phù hợp</Text>
                </View>
              }
              renderItem={({ item }) => {
                let stickerUrl = item.images?.fixed_width_small?.url || item.images?.fixed_width?.url || item.images?.original?.url;
                if (!stickerUrl) return null;
                if (stickerUrl.startsWith('http:')) {
                  stickerUrl = stickerUrl.replace('http:', 'https:');
                }
                return (
                  <TouchableOpacity
                    style={{ flex: 1, alignItems: 'center', margin: 4, borderRadius: 8, backgroundColor: colors.surface, padding: 4 }}
                    onPress={() => onSelectSticker(stickerUrl, 'giphy')}
                  >
                    <Image source={{ uri: stickerUrl }} style={{ width: 90, height: 90 }} resizeMode="contain" />
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </View>
      </View>
    </Modal>
  );
};

// ── Chat Groups Screen ──

export function ChatGroupsScreen({ scope = 'member' }: { scope?: 'member' | 'all' | 'department' }) {
  const router = useRouter();
  const { user } = useAuth();
  const { showAlert, showConfirm } = useAppAlert();
  const tabBarScroll = useTabBarScroll();
  const queryClient = useQueryClient();
  const myGroups = useChatGroups();
  const allGroups = useAllChatGroups();
  const markAsRead = useMarkGroupAsRead();
  const createCustomChatMutation = useCreateCustomChat();
  const deleteConversationMutation = useDeleteConversation();
  const [deletedConversationIds, setDeletedConversationIds] = useState<string[]>([]);
  const [swipedGroupId, setSwipedGroupId] = useState<string | null>(null);
  const [pinnedGroupIds, setPinnedGroupIds] = useState<string[]>([]);
  const [mutedGroupIds, setMutedGroupIds] = useState<Record<string, boolean>>({});
  const [chatFilter, setChatFilter] = useState<'ALL' | 'UNREAD' | 'GROUP' | 'DIRECT'>('ALL');
  const [chatSearchQuery, setChatSearchQuery] = useState('');

  const getDeletedKey = (userId?: string) =>
    `chat_deleted_conversations_${(userId || 'anonymous').replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  const getPinnedKey = (userId?: string) =>
    `chat_pinned_conversations_${(userId || 'anonymous').replace(/[^a-zA-Z0-9_.-]/g, '_')}`;

  useEffect(() => {
    if (!user?.id) return;
    const key = getDeletedKey(user.id);
    SecureStore.getItemAsync(key).then((val) => {
      if (val) {
        try {
          const parsed = JSON.parse(val);
          if (Array.isArray(parsed)) {
            setDeletedConversationIds(parsed);
          }
        } catch (e) {}
      }
    }).catch(() => {});

    const pinnedKey = getPinnedKey(user.id);
    SecureStore.getItemAsync(pinnedKey).then((val) => {
      if (val) {
        try {
          const parsed = JSON.parse(val);
          if (Array.isArray(parsed)) {
            setPinnedGroupIds(parsed);
          }
        } catch (e) {}
      }
    }).catch(() => {});
  }, [user?.id]);

  function handleTogglePinConversation(groupId: string) {
    const nextPinned = pinnedGroupIds.includes(groupId)
      ? pinnedGroupIds.filter((id) => id !== groupId)
      : [groupId, ...pinnedGroupIds];
    setPinnedGroupIds(nextPinned);
    if (user?.id) {
      SecureStore.setItemAsync(getPinnedKey(user.id), JSON.stringify(nextPinned)).catch(() => {});
    }
  }

  async function handleToggleMuteConversation(group: any) {
    const currentMuted = mutedGroupIds[group.id] ?? Boolean(group.isMuted);
    const nextMuted = !currentMuted;
    setMutedGroupIds((prev) => ({ ...prev, [group.id]: nextMuted }));
    try {
      await toggleMuteGroupApi(group.id, nextMuted);
      Toast.show({
        type: 'success',
        text1: nextMuted ? 'Đã tắt thông báo' : 'Đã bật thông báo',
      });
    } catch {
      setMutedGroupIds((prev) => ({ ...prev, [group.id]: currentMuted }));
      Toast.show({ type: 'error', text1: 'Không thể cập nhật thông báo' });
    }
  }

  function handlePromptDeleteConversation(group: any, groupName: string) {
    showConfirm({
      title: 'Xóa đoạn chat?',
      message: `Bạn có chắc chắn muốn xóa đoạn chat "${groupName}"? Toàn bộ lịch sử cuộc trò chuyện phía bạn sẽ bị xóa và không thể khôi phục.`,
      confirmLabel: 'Xóa',
      confirmVariant: 'danger',
      onConfirm: () => {
        // Optimistically hide conversation immediately
        const nextDeleted = Array.from(new Set([...deletedConversationIds, group.id]));
        setDeletedConversationIds(nextDeleted);
        if (user?.id) {
          const key = getDeletedKey(user.id);
          SecureStore.setItemAsync(key, JSON.stringify(nextDeleted)).catch((e) => {
            console.error('SecureStore error saving deleted conversations:', e);
          });
        }

        deleteConversationMutation.mutate(group.id, {
          onSuccess: () => {
            showAlert('Thành công', 'Đã xóa đoạn chat.');
          },
          onError: (err) => {
            showAlert('Lỗi', normalizeApiError(err).message || 'Không thể xóa đoạn chat');
          },
        });
      },
    });
  }
  const groups = scope === 'all' ? allGroups : myGroups;
  const groupItems = useMemo(() => {
    const raw = Array.isArray(groups.data) ? groups.data : [];
    const uniqueMap = new Map<string, any>();
    for (const item of raw) {
      if (item?.id && !uniqueMap.has(item.id)) {
        uniqueMap.set(item.id, item);
      }
    }
    return Array.from(uniqueMap.values())
      .filter((item: any) => {
        if (!item?.id) return false;
        // 1. Hide if deleted by current user
        if (deletedConversationIds.includes(item.id)) return false;
        // 2. Hide 1-1 direct chats without any message from Recent Conversations
        if (item.type === 'DIRECT' && !item.latestMessage) return false;
        return true;
      })
      .sort((a: any, b: any) => {
        const timeA = a.latestMessage?.createdAt
          ? new Date(a.latestMessage.createdAt).getTime()
          : (a.updatedAt ? new Date(a.updatedAt).getTime() : 0);
        const timeB = b.latestMessage?.createdAt
          ? new Date(b.latestMessage.createdAt).getTime()
          : (b.updatedAt ? new Date(b.updatedAt).getTime() : 0);
        return timeB - timeA;
      });
  }, [groups.data, deletedConversationIds]);

  const departmentsQuery = usePublicDepartments({ limit: 100 });
  const employeesQuery = useScopedEmployees({ limit: 100 });

  // Admin Role Detection (Global Admin, Region Admin 1, Region Admin 2)
  const isGlobalAdmin = Boolean(
    user?.roles?.includes('ADMIN') &&
    (!user?.scopes || user?.scopes.length === 0 || user?.scopes?.some((s: any) => s.role === 'ADMIN' && (s.scopeType === 'GLOBAL' || !s.scopeType)))
  );
  const isRegionAdmin = Boolean(
    user?.roles?.includes('ADMIN') &&
    user?.scopes?.some((s: any) => s.role === 'ADMIN' && s.scopeType === 'REGION')
  );
  const isAdmin = isGlobalAdmin || isRegionAdmin || user?.roles?.includes('ADMIN') || user?.roles?.includes('SUPER_ADMIN');

  // Leader Directory Modal State
  const [isLeaderModalVisible, setLeaderModalVisible] = useState(false);
  const [leaderSearch, setLeaderSearch] = useState('');
  const [connectingLeaderId, setConnectingLeaderId] = useState<string | null>(null);

  // Create Group Modal State (Admin)
  const [isCreateGroupModalVisible, setCreateGroupModalVisible] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [memberSearchQuery, setMemberSearchQuery] = useState('');
  const [filterDeptId, setFilterDeptId] = useState<string>('all');
  const [isDeptPickerOpen, setDeptPickerOpen] = useState(false);
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);
  const insets = useSafeAreaInsets();

  // Extract all department leaders
  const departmentLeaders = useMemo(() => {
    const map = new Map<string, {
      userId: string;
      fullName: string;
      userCode?: string;
      avatarUrl?: string | null;
      departmentName: string;
      branchName?: string;
    }>();

    // 1. From departments
    const deptItems = Array.isArray(departmentsQuery.data)
      ? departmentsQuery.data
      : (departmentsQuery.data?.items ?? []);

    for (const d of deptItems) {
      if (d.leader && d.leader.id) {
        const uId = d.leader.id;
        if (uId === user?.id) continue;
        map.set(uId, {
          userId: uId,
          fullName: d.leader.profile?.fullName || d.leader.userCode || 'Trưởng phòng',
          userCode: d.leader.userCode,
          avatarUrl: resolveImageUrl(d.leader.profile?.avatarUrl),
          departmentName: d.name,
          branchName: d.branch?.name,
        });
      }
    }

    // 2. Also check scoped employees for any with role LEADER or leadership positions
    const empItems = Array.isArray(employeesQuery.data)
      ? employeesQuery.data
      : (employeesQuery.data?.items ?? []);

    for (const e of empItems) {
      const isLeaderRole = (e.roles as any)?.some((r: any) => r.role?.code === 'LEADER' || r.code === 'LEADER') ||
        e.position?.name?.toLowerCase().includes('trưởng') ||
        e.position?.name?.toLowerCase().includes('leader') ||
        e.position?.name?.toLowerCase().includes('quản lý');

      if (isLeaderRole && e.id && e.id !== user?.id) {
        if (!map.has(e.id)) {
          map.set(e.id, {
            userId: e.id,
            fullName: e.fullName || e.profile?.fullName || e.userCode || 'Trưởng phòng',
            userCode: e.userCode,
            avatarUrl: resolveImageUrl(e.avatarUrl || e.profile?.avatarUrl),
            departmentName: e.department?.name || 'Phòng ban',
            branchName: undefined,
          });
        }
      }
    }

    return Array.from(map.values());
  }, [departmentsQuery.data, employeesQuery.data, user?.id]);

  const allPresenceUserIds = useMemo(() => {
    const ids = new Set<string>(departmentLeaders.map((l) => l.userId));
    const rawGroupsList = Array.isArray(groups.data) ? groups.data : [];
    for (const g of rawGroupsList) {
      if (g.otherUserId) ids.add(g.otherUserId);
      if (Array.isArray(g.members)) {
        for (const m of g.members) {
          const mId = m.userId || m.user?.id || m.id;
          if (mId && mId !== user?.id) ids.add(mId);
        }
      }
    }
    return Array.from(ids);
  }, [departmentLeaders, groups.data, user?.id]);

  const { getStatus: getUserPresence } = useBatchPresence(allPresenceUserIds);
  const onlineLeadersCount = useMemo(() => {
    return departmentLeaders.filter((l) => getUserPresence(l.userId).isOnline).length;
  }, [departmentLeaders, getUserPresence]);

  const filteredLeaders = useMemo(() => {
    if (!leaderSearch.trim()) return departmentLeaders;
    const q = leaderSearch.toLowerCase().trim();
    return departmentLeaders.filter(
      (l) =>
        l.fullName.toLowerCase().includes(q) ||
        l.departmentName.toLowerCase().includes(q) ||
        (l.userCode && l.userCode.toLowerCase().includes(q)) ||
        (l.branchName && l.branchName.toLowerCase().includes(q))
    );
  }, [departmentLeaders, leaderSearch]);

  // Candidates for Custom Group Creation
  const candidateEmployees = useMemo(() => {
    const raw = Array.isArray(employeesQuery.data)
      ? employeesQuery.data
      : (employeesQuery.data?.items ?? (employeesQuery.data as any)?.data ?? []);

    return raw.filter((e: any) => e.id && e.id !== user?.id);
  }, [employeesQuery.data, user?.id]);

  const filteredCandidateEmployees = useMemo(() => {
    let list = candidateEmployees;
    if (filterDeptId !== 'all') {
      list = list.filter((e: any) => e.department?.id === filterDeptId || e.departmentId === filterDeptId);
    }
    if (memberSearchQuery.trim()) {
      const q = memberSearchQuery.toLowerCase().trim();
      list = list.filter((e: any) => {
        const name = (e.fullName || e.profile?.fullName || '').toLowerCase();
        const code = (e.userCode || '').toLowerCase();
        const dept = (e.department?.name || '').toLowerCase();
        return name.includes(q) || code.includes(q) || dept.includes(q);
      });
    }
    return list;
  }, [candidateEmployees, filterDeptId, memberSearchQuery]);

  const availableDepartments = useMemo(() => {
    const list = Array.isArray(departmentsQuery.data)
      ? departmentsQuery.data
      : (departmentsQuery.data?.items ?? []);
    return list;
  }, [departmentsQuery.data]);

  const selectedMembers = useMemo(() => {
    return candidateEmployees.filter((e: any) => selectedMemberIds.includes(e.id));
  }, [candidateEmployees, selectedMemberIds]);

  const toggleMemberSelection = (userId: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const handleOpenDirectChat = async (leader: { userId: string; fullName: string }) => {
    try {
      setConnectingLeaderId(leader.userId);
      const basePath = user?.roles?.includes('ADMIN') ? '/admin/chat' :
        user?.roles?.includes('HR') ? '/hr/chat' :
          user?.roles?.includes('LEADER') ? '/leader/chat' : '/employee/chat';

      // Check if direct chat already exists in user's chat groups (check raw data, not filtered groupItems)
      const rawGroupsList = Array.isArray(groups.data) ? groups.data : [];
      const existingGroup = rawGroupsList.find((g: any) => {
        if (g.type !== 'DIRECT') return false;
        return g.members?.some((m: any) => m.userId === leader.userId);
      });

      if (existingGroup) {
        if (deletedConversationIds.includes(existingGroup.id)) {
          const nextDeleted = deletedConversationIds.filter((id) => id !== existingGroup.id);
          setDeletedConversationIds(nextDeleted);
          if (user?.id) {
            const key = getDeletedKey(user.id);
            SecureStore.setItemAsync(key, JSON.stringify(nextDeleted)).catch(() => {});
          }
        }
        setLeaderModalVisible(false);
        router.push(`${basePath}/${existingGroup.id}?name=${encodeURIComponent(leader.fullName)}` as any);
        return;
      }

      // Create new direct chat
      const created = await createDirectChat(leader.userId);
      await queryClient.invalidateQueries({ queryKey: ['chat', 'my-groups'] });
      await queryClient.invalidateQueries({ queryKey: ['chat', 'all-groups'] });
      setLeaderModalVisible(false);
      const groupId = created?.id || (created as any)?.data?.id;
      if (groupId) {
        if (deletedConversationIds.includes(groupId)) {
          const nextDeleted = deletedConversationIds.filter((id) => id !== groupId);
          setDeletedConversationIds(nextDeleted);
          if (user?.id) {
            const key = getDeletedKey(user.id);
            SecureStore.setItemAsync(key, JSON.stringify(nextDeleted)).catch(() => {});
          }
        }
        router.push(`${basePath}/${groupId}?name=${encodeURIComponent(leader.fullName)}` as any);
      }
    } catch (err) {
      console.error('Failed to open direct chat with leader:', err);
    } finally {
      setConnectingLeaderId(null);
    }
  };

  const handleCreateGroup = async () => {
    const trimmedName = newGroupName.trim();
    if (!trimmedName) {
      showAlert('Thông báo', 'Vui lòng nhập tên nhóm chat');
      return;
    }
    if (selectedMemberIds.length === 0) {
      showAlert('Thông báo', 'Vui lòng chọn ít nhất 1 thành viên tham gia nhóm');
      return;
    }

    try {
      setIsCreatingGroup(true);
      const res: any = await createCustomChatMutation.mutateAsync({
        name: trimmedName,
        memberIds: selectedMemberIds,
      });
      const newGroupId = res?.id || res?.data?.id;
      setCreateGroupModalVisible(false);
      setNewGroupName('');
      setSelectedMemberIds([]);
      setMemberSearchQuery('');
      setFilterDeptId('all');

      if (newGroupId) {
        const basePath = user?.roles?.includes('ADMIN') ? '/admin/chat' :
          user?.roles?.includes('HR') ? '/hr/chat' :
            user?.roles?.includes('LEADER') ? '/leader/chat' : '/employee/chat';
        router.push(`${basePath}/${newGroupId}?name=${encodeURIComponent(trimmedName)}` as any);
      }
    } catch (err: any) {
      console.error('Failed to create custom group:', err);
      showAlert('Lỗi', normalizeApiError(err)?.message || 'Không thể tạo nhóm chat, vui lòng thử lại');
    } finally {
      setIsCreatingGroup(false);
    }
  };

  const formatShortChatTime = (iso?: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const isToday =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();
    if (isToday) {
      return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
    }
    return `${d.getDate()}/${d.getMonth() + 1}`;
  };

  const unreadGroupsCount = useMemo(
    () => groupItems.filter((g: any) => (g.unreadCount ?? 0) > 0).length,
    [groupItems],
  );
  const customGroupsCount = useMemo(
    () => groupItems.filter((g: any) => g.type !== 'DIRECT').length,
    [groupItems],
  );

  const displayedGroupItems = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    return [...groupItems]
      .filter((g: any) => {
        if (chatFilter === 'UNREAD' && (g.unreadCount ?? 0) <= 0) return false;
        if (chatFilter === 'GROUP' && g.type === 'DIRECT') return false;
        if (chatFilter === 'DIRECT' && g.type !== 'DIRECT') return false;
        if (q) {
          const name = String(g.name || g.department?.name || '').toLowerCase();
          const last = String(g.latestMessage?.content || '').toLowerCase();
          return name.includes(q) || last.includes(q);
        }
        return true;
      })
      .sort((a: any, b: any) => {
        const aPinned = pinnedGroupIds.includes(a.id) ? 1 : 0;
        const bPinned = pinnedGroupIds.includes(b.id) ? 1 : 0;
        return bPinned - aPinned;
      });
  }, [groupItems, chatFilter, chatSearchQuery, pinnedGroupIds]);

  return (
    <View style={[adminChatStyles.screen, { backgroundColor: '#FFFFFF' }]}>
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" translucent={false} />

      {/* Messenger-style Top Header */}
      <View
        style={[
          adminChatStyles.messengerHeader,
          { paddingTop: Math.max(insets.top, Platform.OS === 'ios' ? 44 : 16) + 4 },
        ]}
      >
        <Text style={adminChatStyles.messengerTitle}>Tin nhắn</Text>
        <View style={adminChatStyles.messengerHeaderActions}>
          {departmentLeaders.length > 0 && (
            <TouchableOpacity
              style={adminChatStyles.messengerIconBtn}
              activeOpacity={0.75}
              onPress={() => setLeaderModalVisible(true)}
            >
              <MaterialCommunityIcons name="account-group-outline" size={22} color="#0F172A" />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={adminChatStyles.messengerIconBtn}
            activeOpacity={0.75}
            onPress={() => setCreateGroupModalVisible(true)}
          >
            <MaterialCommunityIcons name="square-edit-outline" size={22} color="#0F172A" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={{ flex: 1, backgroundColor: '#FFFFFF' }}
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 16) + 84,
        }}
        onScroll={tabBarScroll.onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={groups.isRefetching} onRefresh={() => void groups.refetch()} />}
      >
        {/* Search Pill */}
        <View style={adminChatStyles.messengerSearchWrap}>
          <MaterialCommunityIcons name="magnify" size={20} color="#64748B" />
          <TextInput
            style={adminChatStyles.messengerSearchInput}
            placeholder="Tìm kiếm đoạn chat hoặc đồng nghiệp"
            placeholderTextColor="#64748B"
            value={chatSearchQuery}
            onChangeText={setChatSearchQuery}
          />
          {chatSearchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setChatSearchQuery('')} hitSlop={8}>
              <MaterialCommunityIcons name="close-circle" size={18} color="#94A3B8" />
            </TouchableOpacity>
          )}
        </View>

        {/* Horizontal Active Contacts / Stories Strip */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={adminChatStyles.messengerStoriesRow}
          nestedScrollEnabled
        >
          <TouchableOpacity
            style={adminChatStyles.storyTile}
            activeOpacity={0.75}
            onPress={() => setCreateGroupModalVisible(true)}
          >
            <View style={adminChatStyles.storyAddCircle}>
              <MaterialCommunityIcons name="plus" size={26} color="#0F172A" />
            </View>
            <Text style={adminChatStyles.storyName} numberOfLines={1}>
              Tạo nhóm
            </Text>
          </TouchableOpacity>

          {departmentLeaders.map((leader) => {
            const colorScheme = getAvatarColor(leader.fullName);
            const isConnecting = connectingLeaderId === leader.userId;
            const isOnline = getUserPresence(leader.userId).isOnline;
            const shortName = leader.fullName.split(' ').slice(-2).join(' ');

            return (
              <TouchableOpacity
                key={leader.userId}
                style={adminChatStyles.storyTile}
                activeOpacity={0.75}
                disabled={isConnecting}
                onPress={() => handleOpenDirectChat(leader)}
              >
                <View style={adminChatStyles.storyAvatarWrap}>
                  {leader.avatarUrl ? (
                    <Image source={{ uri: leader.avatarUrl }} style={adminChatStyles.storyAvatarImg} />
                  ) : (
                    <View style={[adminChatStyles.storyAvatarImg, { backgroundColor: colorScheme.bg }]}>
                      <Text style={[adminChatStyles.leaderBubbleInitials, { color: colorScheme.text }]}>
                        {getInitials(leader.fullName)}
                      </Text>
                    </View>
                  )}
                  {isOnline && <View style={adminChatStyles.storyOnlineDot} />}
                  {isConnecting && (
                    <View style={adminChatStyles.leaderBubbleLoadingOverlay}>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    </View>
                  )}
                </View>
                <Text style={adminChatStyles.storyName} numberOfLines={1}>
                  {shortName}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Filter Pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={adminChatStyles.filterPillsRow}
          nestedScrollEnabled
        >
          {(
            [
              { key: 'ALL', label: 'Tất cả' },
              {
                key: 'UNREAD',
                label: unreadGroupsCount > 0 ? `Chưa đọc ${unreadGroupsCount}` : 'Chưa đọc',
              },
              {
                key: 'GROUP',
                label: customGroupsCount > 0 ? `Nhóm ${customGroupsCount}` : 'Nhóm',
              },
              { key: 'DIRECT', label: '1-1' },
            ] as const
          ).map((pill) => {
            const active = chatFilter === pill.key;
            return (
              <TouchableOpacity
                key={pill.key}
                activeOpacity={0.75}
                onPress={() => setChatFilter(pill.key)}
                style={[
                  adminChatStyles.filterPillBtn,
                  active && adminChatStyles.filterPillBtnActive,
                ]}
              >
                <Text
                  style={[
                    adminChatStyles.filterPillText,
                    active && adminChatStyles.filterPillTextActive,
                  ]}
                >
                  {pill.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Chat List */}
        <View style={adminChatStyles.messengerListWrap}>
          {displayedGroupItems.length > 0 ? (
            displayedGroupItems.map((group: any) => {
                  const isCompany = !group.departmentId && !group.taskId && group.type !== 'DIRECT' && group.type !== 'CUSTOM';
                  const isDirect = group.type === 'DIRECT';
                  let groupName = group.name ?? group.department?.name ?? 'Nhóm chat';
                  if (isDirect && group.name) {
                    const parts = group.name.split(' - ');
                    if (parts.length === 2) {
                      const myName = user?.fullName || (user?.userCode === 'NV000001' ? 'Admin' : user?.userCode);
                      if (parts[0] === myName || parts[0] === 'User') {
                        groupName = parts[1];
                      } else if (parts[1] === myName || parts[1] === 'User') {
                        groupName = parts[0];
                      }
                    }
                  }
                  const lastMsg = group.latestMessage;
                  let contentPreview = lastMsg?.content ?? '';
                  if (contentPreview.startsWith('GIPHY_STICKER:') || contentPreview.startsWith('LOTTIE_STICKER:') || contentPreview.startsWith('STATIC_STICKER:')) {
                    contentPreview = '[Nhãn dán]';
                  } else if (lastMsg?.fileType === 'AUDIO' || contentPreview === '[Tin nhắn thoại]') {
                    contentPreview = '🎤 [Tin nhắn thoại]';
                  } else if (lastMsg?.fileType === 'IMAGE' || lastMsg?.fileType === 'IMAGE_ALBUM') {
                    contentPreview = '📷 [Hình ảnh]';
                  }
                  const isMine = lastMsg?.sender?.id === user?.id || lastMsg?.senderId === user?.id;
                  const senderName = isMine ? 'Bạn' : (lastMsg?.sender?.profile?.fullName ?? (lastMsg?.sender?.userCode === 'NV000001' ? 'Admin' : lastMsg?.sender?.userCode) ?? 'Ai đó');
                  const lastMsgText = lastMsg
                    ? `${senderName}: ${contentPreview}`
                    : `${group._count?.members ?? group.members?.length ?? 0} thành viên`;
                  const unreadCount = group.unreadCount || 0;

                  // Resolve Avatar & Online Status
                  let avatarUri: string | undefined = undefined;
                  let directUserId: string | undefined = undefined;

                  if (isDirect) {
                    const otherMember = group.members?.find((m: any) => {
                      const mId = m.userId || m.user?.id || m.id;
                      return mId && mId !== user?.id;
                    });
                    directUserId = group.otherUserId || otherMember?.userId || otherMember?.user?.id || otherMember?.id;

                    const matchedEmployee = directUserId
                      ? candidateEmployees.find((e: any) => e.id === directUserId)
                      : candidateEmployees.find((e: any) => {
                          const n = e.fullName || e.profile?.fullName || '';
                          return n.trim().toLowerCase() === groupName.trim().toLowerCase();
                        });

                    if (!directUserId && matchedEmployee?.id) {
                      directUserId = matchedEmployee.id;
                    }

                    const rawAvatar = group.otherUserAvatar ||
                      otherMember?.user?.profile?.avatarUrl ||
                      otherMember?.user?.avatarUrl ||
                      otherMember?.avatarUrl ||
                      matchedEmployee?.profile?.avatarUrl ||
                      matchedEmployee?.avatarUrl;

                    avatarUri = resolveImageUrl(rawAvatar);
                  } else if (group.avatarUrl) {
                    avatarUri = resolveImageUrl(group.avatarUrl);
                  }

                  const colorScheme = getAvatarColor(groupName);
                  const isUserOnline = directUserId ? getUserPresence(directUserId).isOnline : false;
                  const isPinned = pinnedGroupIds.includes(group.id);
                  const isMuted = mutedGroupIds[group.id] ?? Boolean(group.isMuted);
                  const canDelete = isDirect || group.type === 'CUSTOM';

                  return (
                    <SwipeableChatRow
                      key={group.id}
                      isOpen={swipedGroupId === group.id}
                      onOpen={() => setSwipedGroupId(group.id)}
                      onClose={() => setSwipedGroupId((prev) => (prev === group.id ? null : prev))}
                      isMuted={isMuted}
                      isPinned={isPinned}
                      canDelete={canDelete}
                      onToggleMute={() => void handleToggleMuteConversation(group)}
                      onTogglePin={() => handleTogglePinConversation(group.id)}
                      onDelete={() => handlePromptDeleteConversation(group, groupName)}
                    >
                      <TouchableOpacity
                        style={adminChatStyles.messengerRow}
                        activeOpacity={0.7}
                        delayLongPress={350}
                        onLongPress={() => canDelete && handlePromptDeleteConversation(group, groupName)}
                        onPress={() => {
                          if (swipedGroupId) {
                            setSwipedGroupId(null);
                            return;
                          }
                          const basePath = user?.roles?.includes('ADMIN') ? '/admin/chat' :
                            user?.roles?.includes('HR') ? '/hr/chat' :
                              user?.roles?.includes('LEADER') ? '/leader/chat' : '/employee/chat';

                          if (unreadCount > 0) {
                            markAsRead.mutateAsync(group.id).catch(console.error);
                          }

                          router.push(`${basePath}/${group.id}?name=${encodeURIComponent(groupName)}` as any);
                        }}
                      >
                        <View style={adminChatStyles.unreadDotSlot}>
                          {unreadCount > 0 && <View style={adminChatStyles.unreadBlueDot} />}
                        </View>

                        <View style={adminChatStyles.messengerAvatarBox}>
                          {avatarUri ? (
                            <Image
                              source={{ uri: avatarUri }}
                              style={adminChatStyles.messengerAvatarImg}
                            />
                          ) : isDirect ? (
                            <View style={[adminChatStyles.messengerAvatarPlaceholder, { backgroundColor: colorScheme.bg }]}>
                              <Text style={[adminChatStyles.recentGroupAvatarInitials, { color: colorScheme.text }]}>
                                {getInitials(groupName)}
                              </Text>
                            </View>
                          ) : (
                            <View style={[adminChatStyles.messengerAvatarPlaceholder, { backgroundColor: isCompany ? '#E0F2FE' : '#F1F5F9' }]}>
                              <MaterialCommunityIcons
                                name={isCompany ? 'domain' : 'account-group'}
                                size={24}
                                color="#102739"
                              />
                            </View>
                          )}

                          {isDirect && isUserOnline && (
                            <View style={adminChatStyles.messengerOnlineDot} />
                          )}
                        </View>

                        <View style={adminChatStyles.recentGroupInfo}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                            {isPinned && (
                              <MaterialCommunityIcons name="pin" size={14} color="#F59E0B" />
                            )}
                            <Text
                              style={[
                                adminChatStyles.messengerRowTitle,
                                unreadCount > 0 && { fontWeight: '700', color: '#0F172A' },
                              ]}
                              numberOfLines={1}
                            >
                              {groupName}
                            </Text>
                            {isMuted && (
                              <MaterialCommunityIcons name="bell-off-outline" size={14} color="#94A3B8" />
                            )}
                          </View>
                          <Text
                            style={[
                              adminChatStyles.messengerRowSub,
                              unreadCount > 0 && { fontWeight: '600', color: '#0F172A' },
                            ]}
                            numberOfLines={1}
                          >
                            {unreadCount > 1 && !lastMsgText.includes('tin nhắn')
                              ? `${unreadCount} tin nhắn mới • ${lastMsgText}`
                              : lastMsgText}
                          </Text>
                        </View>

                        <View style={adminChatStyles.messengerRightMeta}>
                          <Text
                            style={[
                              adminChatStyles.messengerTimeText,
                              unreadCount > 0 && { color: '#0084FF', fontWeight: '600' },
                            ]}
                          >
                            {formatShortChatTime(lastMsg?.createdAt || group.updatedAt)}
                          </Text>
                          {unreadCount > 0 && (
                            <View style={adminChatStyles.messengerUnreadPill}>
                              <Text style={adminChatStyles.unreadBadgeText}>
                                {unreadCount > 99 ? '99+' : unreadCount}
                              </Text>
                            </View>
                          )}
                        </View>
                      </TouchableOpacity>
                    </SwipeableChatRow>
                  );
                })
              ) : !groups.isLoading ? (
                <EmptyState
                  title="Chưa có đoạn chat"
                  message="Không có cuộc trò chuyện nào khớp với bộ lọc hiện tại."
                />
              ) : null}
        </View>
      </ScrollView>

      {/* ── Modal: Tạo nhóm Chat Mới (Admin - Movie Legend) ── */}
      <Modal
        visible={isCreateGroupModalVisible}
        animationType="slide"
        onRequestClose={() => {
          if (!isCreatingGroup) setCreateGroupModalVisible(false);
        }}
      >
        <View style={{ flex: 1, backgroundColor: '#102739' }}>
          <StatusBar barStyle="light-content" backgroundColor="#102739" translucent={false} />

          {/* Modal Header */}
          <View
            style={[
              adminChatStyles.modalHeaderWrap,
              { paddingTop: Math.max(insets.top, Platform.OS === 'ios' ? 47 : 20) + 10 },
            ]}
          >
            <View style={adminChatStyles.decorativeCurve} />
            <View style={adminChatStyles.modalHeaderRow}>
              <TouchableOpacity
                onPress={() => setCreateGroupModalVisible(false)}
                style={adminChatStyles.modalBackBtn}
                hitSlop={{ top: 20, bottom: 20, left: 20, right: 20 }}
                disabled={isCreatingGroup}
              >
                <MaterialCommunityIcons name="chevron-left" size={32} color="#FFFFFF" />
              </TouchableOpacity>
              <View style={adminChatStyles.modalHeaderTextWrap}>
                <Text style={adminChatStyles.modalTitle}>Tạo nhóm chat</Text>
                <Text style={adminChatStyles.modalSubtitle}>Mời thành viên trong công ty</Text>
              </View>
            </View>
          </View>

          {/* Curved White Sheet */}
          <View style={adminChatStyles.modalCurvedSheet}>
            <View style={adminChatStyles.modalFormContent}>
              {/* Tên nhóm * */}
              <View style={adminChatStyles.formGroup}>
                <Text style={adminChatStyles.formLabel}>
                  Tên nhóm <Text style={{ color: '#EF4444' }}>*</Text>
                </Text>
                <TextInput
                  style={adminChatStyles.formInput}
                  placeholder="Nhập tên nhóm"
                  placeholderTextColor="#94A3B8"
                  value={newGroupName}
                  onChangeText={setNewGroupName}
                />
              </View>

              {/* Thành viên / Đã chọn: X */}
              <View style={adminChatStyles.memberSectionHeader}>
                <Text style={adminChatStyles.formLabel}>Thành viên</Text>
                <Text style={adminChatStyles.selectedCountText}>
                  Đã chọn: {selectedMemberIds.length}
                </Text>
              </View>

              {/* Tìm kiếm */}
              <View style={adminChatStyles.searchBox}>
                <MaterialCommunityIcons name="magnify" size={20} color="#94A3B8" />
                <TextInput
                  style={adminChatStyles.searchInput}
                  placeholder="Tìm tên hoặc mã nhân viên"
                  placeholderTextColor="#94A3B8"
                  value={memberSearchQuery}
                  onChangeText={setMemberSearchQuery}
                />
                {memberSearchQuery.length > 0 && (
                  <TouchableOpacity onPress={() => setMemberSearchQuery('')}>
                    <MaterialCommunityIcons name="close-circle" size={18} color="#94A3B8" />
                  </TouchableOpacity>
                )}
              </View>

              {/* Department Dropdown Button */}
              <TouchableOpacity
                style={adminChatStyles.deptDropdownBtn}
                onPress={() => setDeptPickerOpen(true)}
                activeOpacity={0.7}
              >
                <Text style={adminChatStyles.deptDropdownText} numberOfLines={1}>
                  {filterDeptId === 'all'
                    ? `Tất cả phòng ban · ${candidateEmployees.length}`
                    : `${availableDepartments.find((d: any) => d.id === filterDeptId)?.name || 'Phòng ban'} · ${filteredCandidateEmployees.length}`}
                </Text>
                <MaterialCommunityIcons name="chevron-down" size={20} color="#64748B" />
              </TouchableOpacity>

              {/* Member List */}
              <FlatList
                data={filteredCandidateEmployees}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ paddingBottom: 16 }}
                showsVerticalScrollIndicator={false}
                renderItem={({ item }) => {
                  const isSelected = selectedMemberIds.includes(item.id);
                  const name = item.fullName || item.profile?.fullName || item.userCode || 'Thành viên';
                  const code = item.userCode || '';
                  const dept = item.department?.name || item.departmentName || '';
                  const subText = dept ? `${code}${code ? ' · ' : ''}${dept}` : code;

                  return (
                    <TouchableOpacity
                      style={adminChatStyles.memberItemRow}
                      activeOpacity={0.7}
                      onPress={() => toggleMemberSelection(item.id)}
                    >
                      <View style={[adminChatStyles.checkboxBox, isSelected && adminChatStyles.checkboxBoxSelected]}>
                        {isSelected && <MaterialCommunityIcons name="check" size={14} color="#FFFFFF" />}
                      </View>

                      <View style={adminChatStyles.memberAvatarCircle}>
                        <Text style={adminChatStyles.memberAvatarInitials}>{getInitials(name)}</Text>
                      </View>

                      <View style={adminChatStyles.memberInfoWrap}>
                        <Text style={adminChatStyles.memberName}>{name}</Text>
                        {!!subText && <Text style={adminChatStyles.memberCodeDept}>{subText}</Text>}
                      </View>
                    </TouchableOpacity>
                  );
                }}
                ListEmptyComponent={
                  <View style={{ alignItems: 'center', paddingVertical: 32 }}>
                    <MaterialCommunityIcons name="account-search-outline" size={44} color="#CBD5E1" />
                    <Text style={{ marginTop: 8, fontSize: 14, color: '#94A3B8' }}>Không tìm thấy nhân sự phù hợp</Text>
                  </View>
                }
              />
            </View>

            {/* Fixed Bottom Action Bar */}
            <View style={[adminChatStyles.modalFixedFooter, { paddingBottom: Math.max(insets.bottom, 14) }]}>
              <TouchableOpacity
                style={[
                  adminChatStyles.createGroupSubmitBtn,
                  (!newGroupName.trim() || selectedMemberIds.length === 0 || isCreatingGroup) &&
                    adminChatStyles.createGroupSubmitBtnDisabled,
                ]}
                disabled={!newGroupName.trim() || selectedMemberIds.length === 0 || isCreatingGroup}
                onPress={handleCreateGroup}
                activeOpacity={0.8}
              >
                {isCreatingGroup ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={adminChatStyles.createGroupSubmitBtnText}>Tạo nhóm</Text>
                )}
              </TouchableOpacity>
              <Text style={adminChatStyles.createGroupHelperText}>
                Nhập tên nhóm và chọn thành viên
              </Text>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Modal: Chọn phòng ban ── */}
      <Modal
        visible={isDeptPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setDeptPickerOpen(false)}
      >
        <TouchableOpacity
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}
          activeOpacity={1}
          onPress={() => setDeptPickerOpen(false)}
        >
          <View style={{ backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, maxHeight: '70%' }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A' }}>Chọn phòng ban</Text>
              <TouchableOpacity onPress={() => setDeptPickerOpen(false)} hitSlop={10}>
                <MaterialCommunityIcons name="close" size={22} color="#64748B" />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              <TouchableOpacity
                style={{
                  paddingVertical: 14,
                  borderBottomWidth: 1,
                  borderBottomColor: '#F1F5F9',
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
                onPress={() => {
                  setFilterDeptId('all');
                  setDeptPickerOpen(false);
                }}
              >
                <Text style={{ fontSize: 15, fontWeight: filterDeptId === 'all' ? '700' : '500', color: filterDeptId === 'all' ? '#102739' : '#0F172A' }}>
                  Tất cả phòng ban · {candidateEmployees.length}
                </Text>
                {filterDeptId === 'all' && (
                  <MaterialCommunityIcons name="check" size={20} color="#102739" />
                )}
              </TouchableOpacity>

              {availableDepartments.map((dept: any) => {
                const count = candidateEmployees.filter((e: any) => e.department?.id === dept.id || e.departmentId === dept.id).length;
                const isSelected = filterDeptId === dept.id;

                return (
                  <TouchableOpacity
                    key={dept.id}
                    style={{
                      paddingVertical: 14,
                      borderBottomWidth: 1,
                      borderBottomColor: '#F1F5F9',
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                    onPress={() => {
                      setFilterDeptId(dept.id);
                      setDeptPickerOpen(false);
                    }}
                  >
                    <Text style={{ fontSize: 15, fontWeight: isSelected ? '700' : '500', color: isSelected ? '#102739' : '#0F172A' }}>
                      {dept.name} · {count}
                    </Text>
                    {isSelected && (
                      <MaterialCommunityIcons name="check" size={20} color="#102739" />
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Modal: Danh sách Tất cả Trưởng phòng ── */}
      <Modal
        visible={isLeaderModalVisible}
        animationType="slide"
        onRequestClose={() => setLeaderModalVisible(false)}
      >
        <View style={{ flex: 1, backgroundColor: '#102739' }}>
          <StatusBar barStyle="light-content" backgroundColor="#102739" translucent={false} />

          {/* Modal Header */}
          <View
            style={[
              adminChatStyles.modalHeaderWrap,
              { paddingTop: Math.max(insets.top, Platform.OS === 'ios' ? 47 : 20) + 10 },
            ]}
          >
            <View style={adminChatStyles.decorativeCurve} />
            <View style={adminChatStyles.modalHeaderRow}>
              <TouchableOpacity
                onPress={() => setLeaderModalVisible(false)}
                style={adminChatStyles.modalBackBtn}
                hitSlop={{ top: 20, bottom: 20, left: 20, right: 20 }}
              >
                <MaterialCommunityIcons name="chevron-left" size={32} color="#FFFFFF" />
              </TouchableOpacity>
              <View style={adminChatStyles.modalHeaderTextWrap}>
                <Text style={adminChatStyles.modalTitle}>Trưởng phòng</Text>
                <Text style={adminChatStyles.modalSubtitle}>Chọn Trưởng phòng để nhắn tin trao đổi công việc</Text>
              </View>
            </View>
          </View>

          {/* Curved Sheet */}
          <View style={adminChatStyles.modalCurvedSheet}>
            <View style={{ paddingHorizontal: 20, paddingTop: 16, flex: 1 }}>
              {/* Search */}
              <View style={adminChatStyles.searchBox}>
                <MaterialCommunityIcons name="magnify" size={20} color="#94A3B8" />
                <TextInput
                  style={adminChatStyles.searchInput}
                  placeholder="Tìm theo tên hoặc phòng ban..."
                  placeholderTextColor="#94A3B8"
                  value={leaderSearch}
                  onChangeText={setLeaderSearch}
                />
                {leaderSearch.length > 0 && (
                  <TouchableOpacity onPress={() => setLeaderSearch('')}>
                    <MaterialCommunityIcons name="close-circle" size={18} color="#94A3B8" />
                  </TouchableOpacity>
                )}
              </View>

              {/* List */}
              <FlatList
                data={filteredLeaders}
                keyExtractor={(item) => item.userId}
                contentContainerStyle={{ paddingBottom: 24, paddingTop: 8 }}
                showsVerticalScrollIndicator={false}
                renderItem={({ item }) => {
                  const colorScheme = getAvatarColor(item.fullName);
                  return (
                    <TouchableOpacity
                      style={adminChatStyles.leaderModalItemRow}
                      activeOpacity={0.7}
                      disabled={connectingLeaderId === item.userId}
                      onPress={() => handleOpenDirectChat(item)}
                    >
                      <View style={adminChatStyles.leaderModalAvatarWrap}>
                        {item.avatarUrl ? (
                          <Image source={{ uri: item.avatarUrl }} style={adminChatStyles.leaderModalAvatar} />
                        ) : (
                          <View style={[adminChatStyles.leaderModalAvatar, { backgroundColor: colorScheme.bg }]}>
                            <Text style={[adminChatStyles.leaderAvatarInitials, { color: colorScheme.text }]}>
                              {getInitials(item.fullName)}
                            </Text>
                          </View>
                        )}
                        {getUserPresence(item.userId).isOnline ? (
                          <View style={adminChatStyles.activeOnlineDotSmall} />
                        ) : null}
                      </View>

                      <View style={adminChatStyles.leaderInfoWrap}>
                        <Text style={adminChatStyles.leaderName}>{item.fullName}</Text>
                        <Text style={adminChatStyles.leaderDept} numberOfLines={1}>
                          {item.departmentName.startsWith('Trưởng phòng')
                            ? item.departmentName
                            : `Trưởng phòng ${item.departmentName}`}
                          {item.branchName ? ` (${item.branchName})` : ''}
                        </Text>
                      </View>

                      <View style={adminChatStyles.leaderChatPillBtn}>
                        {connectingLeaderId === item.userId ? (
                          <ActivityIndicator size="small" color="#102739" />
                        ) : (
                          <>
                            <MaterialCommunityIcons name="chat-outline" size={16} color="#102739" />
                            <Text style={adminChatStyles.leaderChatPillText}>Nhắn tin</Text>
                          </>
                        )}
                      </View>
                    </TouchableOpacity>
                  );
                }}
                ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ── Chat Room Screen ──

export function ChatRoomScreen({ groupId, groupName }: { groupId: string; groupName?: string }) {
  const router = useRouter();
  const { user } = useAuth();
  const { showAlert, showConfirm } = useAppAlert();
  const { setActiveGroupId } = useActiveChat();

  useEffect(() => {
    setActiveGroupId(groupId);
    return () => {
      setActiveGroupId(null);
    };
  }, [groupId, setActiveGroupId]);

  const queryClient = useQueryClient();
  const messages = useChatMessages(groupId);
  const sendMessage = useSendMessage(groupId);
  const deleteMessage = useDeleteMessage(groupId);
  const deleteConversationMutation = useDeleteConversation();
  const pinnedMessagesQuery = usePinnedMessages(groupId);
  const togglePinMutation = useTogglePinMessage(groupId);
  const pinnedItems = pinnedMessagesQuery.data?.items ?? [];
  const latestPinned = pinnedItems[0];
  const markAsRead = useMarkGroupAsRead();
  const myGroups = useChatGroups();
  const allGroups = useAllChatGroups();

  const myList = Array.isArray(myGroups.data) ? myGroups.data : [];
  const allList = Array.isArray(allGroups.data) ? allGroups.data : [];
  const currentGroup = myList.find((g: any) => g.id === groupId) || allList.find((g: any) => g.id === groupId);
  const roomTheme = useMemo(
    () => getChatTheme((currentGroup as any)?.themeKey),
    [(currentGroup as any)?.themeKey],
  );
  const roomBackgroundUrl = useMemo(() => {
    const raw = (currentGroup as any)?.backgroundUrl;
    return raw ? resolveImageUrl(raw) : null;
  }, [(currentGroup as any)?.backgroundUrl]);

  const otherUserId = useMemo(() => {
    const cg = currentGroup as any;
    if (cg?.otherUserId) return cg.otherUserId as string;
    if (cg?.type === 'DIRECT' && Array.isArray(cg?.members)) {
      const other = cg.members.find((m: any) => (m.userId || m.id) !== user?.id);
      return (other?.userId || other?.id) as string | undefined;
    }
    return undefined;
  }, [currentGroup, user?.id]);

  const { getStatus: getRoomUserPresence, formatPresence: formatRoomUserPresence } = useBatchPresence([otherUserId]);

  const isGlobalAdmin = Boolean(
    user?.roles?.includes('ADMIN') &&
    (!user?.scopes || user?.scopes.length === 0 || user?.scopes?.some((s: any) => s.role === 'ADMIN' && (s.scopeType === 'GLOBAL' || !s.scopeType)))
  );
  const isRegionAdmin = Boolean(
    user?.roles?.includes('ADMIN') &&
    user?.scopes?.some((s: any) => s.role === 'ADMIN' && s.scopeType === 'REGION')
  );
  const isAdmin = isGlobalAdmin || isRegionAdmin || user?.roles?.includes('ADMIN') || user?.roles?.includes('SUPER_ADMIN');

  const canFetchScopedDept = Boolean(
    isAdmin ||
    user?.roles?.includes('HR') ||
    (currentGroup?.departmentId && (user?.departmentId === currentGroup.departmentId || (user as any)?.ledDepartmentIds?.includes(currentGroup.departmentId)))
  );

  const employees = useScopedEmployees(
    {
      limit: 100,
      departmentId: canFetchScopedDept ? currentGroup?.departmentId : undefined
    },
    canFetchScopedDept
  );
  const groupMembersQuery = useGroupMembers(groupId);

  const availableMembers = useMemo(() => {
    // 1. From group members API
    const fromApi = groupMembersQuery.data;
    if (Array.isArray(fromApi) && fromApi.length > 0) {
      return fromApi.map((m: any) => ({
        id: m.userId || m.id || m.user?.id,
        userCode: m.userCode || m.user?.userCode || '',
        fullName: m.fullName || m.user?.profile?.fullName || m.user?.userCode || m.userCode || 'Thành viên',
        avatarUrl: m.avatarUrl || m.user?.profile?.avatarUrl || null,
      })).filter((item: any) => item.id);
    }

    // 2. From currentGroup.members (populated by getMyGroups / getAllGroups)
    if (currentGroup?.members && Array.isArray(currentGroup.members) && currentGroup.members.length > 0) {
      return currentGroup.members
        .map((m: any) => {
          const u = m.user;
          const uId = m.userId || u?.id || m.id;
          if (!uId) return null;
          return {
            id: uId,
            userCode: u?.userCode || m.userCode || '',
            fullName: u?.profile?.fullName || m.fullName || u?.userCode || m.userCode || 'Thành viên',
            avatarUrl: u?.profile?.avatarUrl || m.avatarUrl || null,
          };
        })
        .filter(Boolean) as any[];
    }

    // 3. Fallback to employees if available (for admin/HR users)
    const rawEmployees = Array.isArray(employees.data) ? employees.data : (employees.data?.items ?? []);
    if (Array.isArray(rawEmployees) && rawEmployees.length > 0) {
      return rawEmployees.map((item: any) => ({
        id: item.id,
        userCode: item.userCode || '',
        fullName: item.profile?.fullName || item.fullName || item.userCode || 'Thành viên',
        avatarUrl: item.profile?.avatarUrl || item.avatarUrl || null,
      }));
    }

    return [];
  }, [groupMembersQuery.data, currentGroup?.members, employees.data]);

  const otherUserAvatar = useMemo(() => {
    const cg = currentGroup as any;
    if (cg?.otherUserAvatar) return resolveImageUrl(cg.otherUserAvatar);
    if (cg?.type === 'DIRECT') {
      const other = availableMembers.find((m: any) => m.id !== user?.id);
      if (other?.avatarUrl) return resolveImageUrl(other.avatarUrl);
    }
    if (cg?.avatarUrl) return resolveImageUrl(cg.avatarUrl);
    return undefined;
  }, [currentGroup, availableMembers, user?.id]);

  const mentionCandidates = useMemo(() => {
    return availableMembers.filter((m: any) => m.id !== user?.id);
  }, [availableMembers, user?.id]);

  const callCandidates = useMemo(() => {
    return availableMembers.filter((m: any) => m.id !== user?.id);
  }, [availableMembers, user?.id]);
  const insets = useSafeAreaInsets();
  const inputBottomPadding = useRef(new Animated.Value(Math.max(insets.bottom, 8))).current;

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      Animated.timing(inputBottomPadding, {
        toValue: 8,
        duration: e?.duration || 250,
        useNativeDriver: false,
      }).start();
    });

    const hideSub = Keyboard.addListener(hideEvent, (e) => {
      Animated.timing(inputBottomPadding, {
        toValue: Math.max(insets.bottom, 8),
        duration: e?.duration || 250,
        useNativeDriver: false,
      }).start();
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [insets.bottom]);

  const [text, setText] = useState('');
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [viewingImage, setViewingImage] = useState<string | null>(null);

  const [showMentions, setShowMentions] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [showGroupInfoModal, setShowGroupInfoModal] = useState(false);
  const [groupInfoInitialTab, setGroupInfoInitialTab] = useState<'MAIN' | 'PINNED'>('MAIN');
  const [memberProfilePopup, setMemberProfilePopup] = useState<{
    id: string;
    fullName: string;
    avatarUrl?: string | null;
    position?: string;
    department?: string;
  } | null>(null);
  const [openingDirectChat, setOpeningDirectChat] = useState(false);

  function resolveRoleDisplayLabel(emp: any, fallbackRoles?: any[]): string | undefined {
    const rawPos =
      emp?.profile?.position?.name ||
      emp?.position?.name ||
      (typeof emp?.profile?.position === 'string' ? emp.profile.position : undefined) ||
      (typeof emp?.position === 'string' ? emp.position : undefined) ||
      emp?.profile?.jobTitle ||
      emp?.jobTitle;

    const rawRoles: string[] = [];
    if (Array.isArray(emp?.roles)) {
      emp.roles.forEach((r: any) => {
        const code = r?.role?.code || r?.code || (typeof r === 'string' ? r : '');
        if (code) rawRoles.push(String(code).toUpperCase());
      });
    }
    if (typeof emp?.role === 'string' && emp.role) {
      rawRoles.push(emp.role.toUpperCase());
    }
    if (Array.isArray(fallbackRoles)) {
      fallbackRoles.forEach((r: any) => {
        const code = r?.role?.code || r?.code || (typeof r === 'string' ? r : '');
        if (code) rawRoles.push(String(code).toUpperCase());
      });
    }

    let roleLabel: string | undefined;
    if (rawRoles.some((c) => c.includes('ADMIN'))) roleLabel = 'Admin';
    else if (rawRoles.some((c) => c.includes('ACCOUNTANT_LEADER') || c.includes('CHIEF_ACCOUNTANT')))
      roleLabel = 'Kế toán trưởng';
    else if (rawRoles.some((c) => c.includes('ACCOUNTANT'))) roleLabel = 'Kế toán';
    else if (rawRoles.some((c) => c === 'HR' || c.includes('HR'))) roleLabel = 'Nhân sự (HR)';
    else if (rawRoles.some((c) => c.includes('LEADER'))) roleLabel = 'Leader';
    else if (rawRoles.some((c) => c.includes('EMPLOYEE'))) roleLabel = 'Nhân viên';

    if (rawPos && roleLabel && !rawPos.toLowerCase().includes(roleLabel.toLowerCase())) {
      return `${rawPos} (${roleLabel})`;
    }
    return rawPos || roleLabel;
  }

  function handleOpenMemberProfile(
    targetUserId: string,
    fallbackName: string,
    fallbackAvatar?: string | null,
    fallbackRoles?: any[],
  ) {
    if (!targetUserId || targetUserId === user?.id) return;
    const rawEmployees = Array.isArray(employees.data)
      ? employees.data
      : employees.data?.items ?? [];
    const emp = rawEmployees.find((e: any) => e?.id === targetUserId);
    const fullName =
      emp?.profile?.fullName || emp?.fullName || fallbackName || emp?.userCode || 'Thành viên';
    const avatarUrl = emp?.profile?.avatarUrl || emp?.avatarUrl || fallbackAvatar || null;
    const position = resolveRoleDisplayLabel(emp, fallbackRoles);
    const department = emp?.primaryDepartment?.name || emp?.department?.name || undefined;
    setMemberProfilePopup({
      id: targetUserId,
      fullName,
      avatarUrl,
      position,
      department,
    });
  }

  async function handleStartDirectFromPopup(target: { id: string; fullName: string }) {
    if (openingDirectChat) return;
    setOpeningDirectChat(true);
    try {
      const existingDirect = myList.find(
        (g: any) =>
          g.type === 'DIRECT' &&
          (g.otherUserId === target.id ||
            g.members?.some((m: any) => (m.userId || m.id) === target.id)),
      );
      let targetGroupId = existingDirect?.id;
      if (!targetGroupId) {
        const res: any = await createDirectChat(target.id);
        targetGroupId = res?.id || res?.data?.id || res?.group?.id;
        void queryClient.invalidateQueries({ queryKey: chatKeys.groups() });
      }
      setMemberProfilePopup(null);
      if (targetGroupId && targetGroupId !== groupId) {
        const basePath = user?.roles?.includes('ADMIN')
          ? '/admin/chat'
          : user?.roles?.includes('HR')
          ? '/hr/chat'
          : user?.roles?.includes('LEADER')
          ? '/leader/chat'
          : '/employee/chat';
        router.push(`${basePath}/${targetGroupId}?name=${encodeURIComponent(target.fullName)}` as any);
      }
    } catch (err) {
      Toast.show({
        type: 'error',
        text1: 'Không thể mở đoạn chat',
        text2: normalizeApiError(err)?.message || 'Vui lòng thử lại.',
      });
    } finally {
      setOpeningDirectChat(false);
    }
  }

  const filteredMentionItems = useMemo(() => {
    const normalizeText = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase();

    const q = normalizeText(mentionQuery.trim());
    const matchedMembers = mentionCandidates.filter((e: any) =>
      normalizeText(e.fullName ?? e.userCode ?? '').includes(q),
    );

    const isGroupChat = currentGroup?.type !== 'DIRECT';
    const matchesAll =
      !q ||
      'all'.includes(q) ||
      'tat ca'.includes(q) ||
      'moi nguoi'.includes(q);

    if (isGroupChat && matchesAll && mentionCandidates.length > 0) {
      return [
        {
          id: '__ALL__',
          isAll: true,
          fullName: 'All',
          subtitle: `Thông báo đến tất cả (${mentionCandidates.length} người)`,
        },
        ...matchedMembers,
      ];
    }

    return matchedMembers;
  }, [mentionCandidates, mentionQuery, currentGroup?.type]);
  const [mentions, setMentions] = useState<string[]>([]);
  const [isStickerOpen, setIsStickerOpen] = useState(false);
  const [isCallModalVisible, setIsCallModalVisible] = useState(false);
  const [isRoomMenuVisible, setRoomMenuVisible] = useState(false);
  const [activeActionMessage, setActiveActionMessage] = useState<any | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [localHiddenMessageIds, setLocalHiddenMessageIds] = useState<string[]>([]);
  const [forwardMessageData, setForwardMessageData] = useState<any | null>(null);
  const [isForwarding, setIsForwarding] = useState<boolean>(false);
  const [showEmojiPickerModal, setShowEmojiPickerModal] = useState<boolean>(false);

  useEffect(() => {
    if (!groupId || !user?.id) return;
    const storageKey = `@chat_hidden_msgs_${groupId}_${user.id}`;
    SecureStore.getItemAsync(storageKey).then((val) => {
      if (val) {
        try {
          const parsed = JSON.parse(val);
          if (Array.isArray(parsed)) {
            setLocalHiddenMessageIds(parsed);
          }
        } catch (e) {}
      }
    }).catch(() => {});
  }, [groupId, user?.id]);

  const [replyingMessage, setReplyingMessage] = useState<any | null>(null);
  const [detailMessage, setDetailMessage] = useState<any | null>(null);
  const [detailTab, setDetailTab] = useState<'reactions' | 'seen'>('reactions');
  const [selectedReactionFilter, setSelectedReactionFilter] = useState<string>('ALL');
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const flatListRef = useRef<FlatList>(null);

  // Voice recording state
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [isUploadingVoice, setIsUploadingVoice] = useState(false);
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
      }
    };
  }, []);

  async function startRecording() {
    if (!SafeAudio || !isAudioAvailable) {
      showAlert(
        'Cần cập nhật bản Native',
        'Ứng dụng đang chạy trên bản cài đặt chưa nạp module Microphone (ExponentAV). Vui lòng cập nhật/build lại bản native mới (iOS/Android) để sử dụng tính năng ghi âm.'
      );
      return;
    }
    try {
      const permission = await SafeAudio.requestPermissionsAsync();
      if (!permission.granted) {
        showAlert('Quyền Micro', 'Vui lòng cấp quyền Microphone trong Cài đặt để gửi tin nhắn thoại.');
        return;
      }

      await SafeAudio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });

      const newRecording = new SafeAudio.Recording();
      await newRecording.prepareToRecordAsync(SafeAudio.RecordingOptionsPresets.HIGH_QUALITY);
      await newRecording.startAsync();

      setRecording(newRecording);
      setIsRecording(true);
      setRecordingDuration(0);

      recordingTimerRef.current = setInterval(() => {
        setRecordingDuration(prev => prev + 1);
      }, 1000);
    } catch (err) {
      console.error('Failed to start recording', err);
      showAlert('Lỗi', 'Không thể bắt đầu ghi âm. Vui lòng kiểm tra quyền micro.');
    }
  }

  async function stopAndDiscardRecording() {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setIsRecording(false);
    setRecordingDuration(0);
    if (recording) {
      try {
        await recording.stopAndUnloadAsync();
      } catch (e) {}
      setRecording(null);
    }
  }

  async function stopAndSendRecording() {
    if (!recording) return;
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setIsRecording(false);
    setIsUploadingVoice(true);

    try {
      await recording.stopAndUnloadAsync();
      const uri = recording.getURI();
      setRecording(null);

      if (!uri) throw new Error('Không tìm thấy file ghi âm');

      const uploadRes = await uploadFile({
        uri,
        name: `voice-${Date.now()}.m4a`,
        mimeType: 'audio/m4a',
        purpose: 'TASK_ATTACHMENT',
      });

      await sendMessage.mutateAsync({
        content: '[Tin nhắn thoại]',
        fileUrl: uploadRes.fileUrl,
        fileType: 'AUDIO',
        fileName: `voice-${Date.now()}.m4a`,
      });
    } catch (error) {
      console.error('Failed to upload/send voice note:', error);
      showAlert('Lỗi', 'Không thể gửi tin nhắn thoại');
    } finally {
      setIsUploadingVoice(false);
      setRecordingDuration(0);
    }
  }

  const deleteMessageMutation = useDeleteMessage(groupId);
  const reactMessageMutation = useReactMessage(groupId);
  const reactionDetailsQuery = useMessageReactionDetails(groupId, detailMessage?.id || '', !!detailMessage);
  const seenDetailsQuery = useMessageSeenDetails(groupId, detailMessage?.id || '', !!detailMessage);
  const { initiateCall } = useVoiceCall();

  async function handleCopyText(content?: string) {
    if (!content) return;
    await Clipboard.setStringAsync(content);
    setActiveActionMessage(null);
    showAlert('Thành công', 'Đã sao chép tin nhắn');
  }

  async function handleDownloadImage(imageUrl?: string) {
    if (!imageUrl) return;
    setIsDownloading(true);
    try {
      const fullUrl = resolveImageUrl(imageUrl) || imageUrl;
      await downloadAndSaveImage(fullUrl);
      showAlert('Thành công', 'Đã lưu ảnh vào thiết bị');
    } catch (e) {
      showAlert('Lỗi', 'Không thể lưu ảnh vào thiết bị');
    } finally {
      setIsDownloading(false);
      setActiveActionMessage(null);
    }
  }

  function handleRecallMessage(msg: any) {
    if (!msg?.id) return;
    setActiveActionMessage(null);
    showConfirm({
      title: 'Thu hồi tin nhắn',
      message: 'Bạn có chắc chắn muốn thu hồi tin nhắn này với tất cả mọi người?',
      confirmLabel: 'Thu hồi',
      confirmVariant: 'danger',
      onConfirm: () => {
        deleteMessageMutation.mutate(msg.id, {
          onError: (err) => {
            showAlert('Lỗi', normalizeApiError(err).message);
          },
        });
      },
    });
  }

  function handleDeleteForMe(msg: any) {
    if (!msg?.id) return;
    setActiveActionMessage(null);
    showConfirm({
      title: 'Xóa ở phía bạn',
      message: 'Tin nhắn này sẽ bị xóa khỏi thiết bị của bạn nhưng vẫn hiển thị với những người khác trong cuộc trò chuyện.',
      confirmLabel: 'Xóa',
      confirmVariant: 'danger',
      onConfirm: async () => {
        const updated = [...localHiddenMessageIds, msg.id];
        setLocalHiddenMessageIds(updated);
        if (groupId && user?.id) {
          await SecureStore.setItemAsync(
            `@chat_hidden_msgs_${groupId}_${user.id}`,
            JSON.stringify(updated)
          ).catch(() => {});
        }
        showAlert('Thành công', 'Đã xóa tin nhắn ở phía bạn');
      },
    });
  }

  function handleReportMessage(msg: any) {
    setActiveActionMessage(null);
    showConfirm({
      title: 'Báo cáo tin nhắn',
      message: 'Bạn có chắc chắn muốn báo cáo tin nhắn này vì vi phạm quy định tiêu chuẩn cộng đồng hoặc công ty?',
      confirmLabel: 'Báo cáo',
      confirmVariant: 'danger',
      onConfirm: () => {
        showAlert('Đã gửi báo cáo', 'Cảm ơn bạn. Báo cáo của bạn đã được chuyển tới quản trị viên để xem xét.');
      },
    });
  }

  async function handleForwardToGroup(targetGroupId: string, targetGroupName?: string) {
    if (!forwardMessageData) return;
    setIsForwarding(true);
    try {
      await sendChatMessage(targetGroupId, {
        content: forwardMessageData.content,
        fileUrl: forwardMessageData.fileUrl,
        fileType: forwardMessageData.fileType,
        fileName: forwardMessageData.fileName,
      });
      setForwardMessageData(null);
      showAlert('Thành công', `Đã chuyển tiếp tin nhắn đến ${targetGroupName || 'cuộc trò chuyện'}`);
    } catch (err) {
      showAlert('Lỗi', 'Không thể chuyển tiếp tin nhắn');
    } finally {
      setIsForwarding(false);
    }
  }

  // Sort newest first for inverted list with defensive filtering
  const sortedMessages = useMemo(() => {
    const raw = Array.isArray(messages.data)
      ? messages.data
      : (messages.data as any)?.items ?? [];
    if (!Array.isArray(raw)) return [];

    const seen = new Set<string>();
    const unique = raw.filter((m: any) => {
      if (!m || typeof m !== 'object') return false;
      const key = m.id || m._tempId;
      if (!key || seen.has(key)) return false;
      if (m.id && localHiddenMessageIds.includes(m.id)) return false;
      seen.add(key);
      return true;
    });

    return unique.sort((a: any, b: any) => {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeB - timeA;
    });
  }, [messages.data, localHiddenMessageIds]);

  const { joinChatRoom } = useSocketStatus();

  useEffect(() => {
    if (groupId) {
      joinChatRoom(groupId);
      markAsRead.mutateAsync(groupId).catch(console.error);
    }
  }, [groupId, joinChatRoom]);

  // Mark as read when receiving a new message from other users while in room
  const latestMessageId = sortedMessages[0]?.id;
  const isLatestFromOther = sortedMessages[0] && sortedMessages[0].senderId !== user?.id && sortedMessages[0].sender?.id !== user?.id;
  useEffect(() => {
    if (groupId && latestMessageId && isLatestFromOther) {
      markAsRead.mutateAsync(groupId).catch(console.error);
    }
  }, [groupId, latestMessageId, isLatestFromOther]);

  async function handleSendSticker(stickerUrl: string, type: string) {
    setIsStickerOpen(false);
    try {
      let prefix = type === 'lottie' ? 'LOTTIE_STICKER:' : 'STATIC_STICKER:';
      if (type === 'giphy') prefix = 'GIPHY_STICKER:';

      await sendMessage.mutateAsync({
        content: `${prefix}${stickerUrl}`,
      });
    } catch (error) {
      console.error(error);
      showAlert('Lỗi', 'Không thể gửi nhãn dán');
    }
  }

  const [selectedImages, setSelectedImages] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState<{
    uri: string;
    name: string;
    mimeType: string;
    size?: number;
  } | null>(null);
  const [viewingAlbum, setViewingAlbum] = useState<string[] | null>(null);

  async function pickDocument() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (asset.size && asset.size > 50 * 1024 * 1024) {
        Toast.show({
          type: 'error',
          text1: 'File quá lớn',
          text2: 'Dung lượng tệp tối đa là 50MB.',
        });
        return;
      }
      setSelectedFile({
        uri: asset.uri,
        name: asset.name || `file-${Date.now()}`,
        mimeType: asset.mimeType || 'application/octet-stream',
        size: asset.size,
      });
    } catch {
      Toast.show({
        type: 'error',
        text1: 'Không thể chọn tệp',
        text2: 'Vui lòng thử lại.',
      });
    }
  }

  async function pickImage() {
    const hasPermission = await requestMediaLibraryPermissionWithFallback();
    if (!hasPermission) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      allowsMultipleSelection: true,
      selectionLimit: 5,
    });
    if (!result.canceled && result.assets.length > 0) {
      const newUris = result.assets.map(a => a.uri);
      setSelectedImages(prev => [...prev, ...newUris].slice(0, 5));
    }
  }

  function handleTextChange(val: string) {
    setText(val);
    const lastWord = val.split(/\s+/).pop();
    if (lastWord?.startsWith('@')) {
      setShowMentions(true);
      setMentionQuery(lastWord.slice(1).toLowerCase());
    } else {
      setShowMentions(false);
    }
  }

  function handleSelectMention(emp: any) {
    const match = text.match(/(^|\s)@[^\s]*$/);
    const prefix = match ? text.slice(0, text.length - match[0].length) + match[1] : text;
    const mentionText = emp.isAll ? '@All' : `@${emp.fullName ?? emp.userCode}`;
    const newText = `${prefix}${mentionText} `;
    setText(newText);

    if (emp.isAll) {
      const allIds = mentionCandidates.map((m: any) => m.id).filter(Boolean);
      setMentions((prev) => Array.from(new Set([...prev, ...allIds])));
    } else if (!mentions.includes(emp.id)) {
      setMentions((prev) => [...prev, emp.id]);
    }
    setShowMentions(false);
  }

  function handleRetryMessage(failedMsg: any) {
    if (!failedMsg) return;
    CustomAlert.alert(
      'Không thể gửi tin nhắn',
      'Tin nhắn chưa được gửi đi. Bạn muốn làm gì?',
      [
        {
          text: 'Xóa tin',
          style: 'destructive',
          onPress: () => {
            queryClient.setQueryData(chatKeys.messages(groupId), (old: any) => {
              if (!old) return old;
              const filterOut = (list: any[]) => list.filter((m: any) => m.id !== failedMsg.id && m._tempId !== failedMsg._tempId);
              if (old.items && Array.isArray(old.items)) {
                return { ...old, items: filterOut(old.items) };
              }
              if (Array.isArray(old)) return filterOut(old);
              return old;
            });
          },
        },
        {
          text: 'Gửi lại',
          onPress: () => {
            const payload = failedMsg._payload || {
              content: failedMsg.content,
              fileUrl: failedMsg.fileUrl,
              fileType: failedMsg.fileType,
              fileName: failedMsg.fileName,
              mentions: failedMsg.mentions,
              replyToId: failedMsg.replyToId,
              replyTo: failedMsg.replyTo,
            };
            queryClient.setQueryData(chatKeys.messages(groupId), (old: any) => {
              if (!old) return old;
              const filterOut = (list: any[]) => list.filter((m: any) => m.id !== failedMsg.id && m._tempId !== failedMsg._tempId);
              if (old.items && Array.isArray(old.items)) {
                return { ...old, items: filterOut(old.items) };
              }
              if (Array.isArray(old)) return filterOut(old);
              return old;
            });
            sendMessage.mutate(payload);
          },
        },
        {
          text: 'Đóng',
          style: 'cancel',
        },
      ]
    );
  }

  async function handleSend() {
    if (isUploading) return;
    if (!text.trim() && selectedImages.length === 0 && !selectedFile) return;
    const content = text.trim();
    const currentMentions = [...mentions];
    setText('');
    setMentions([]);
    const currentImages = [...selectedImages];
    setSelectedImages([]);
    const currentFile = selectedFile;
    setSelectedFile(null);
    const currentReplyTo = replyingMessage;
    setReplyingMessage(null);

    if (currentFile) {
      setIsUploading(true);
      try {
        const uploaded = await uploadFile({
          uri: currentFile.uri,
          name: currentFile.name,
          mimeType: currentFile.mimeType || 'application/octet-stream',
          purpose: 'TASK_ATTACHMENT',
        });
        await sendMessage.mutateAsync({
          content: content || undefined,
          fileUrl: uploaded.fileUrl,
          fileType: 'FILE',
          fileName: currentFile.name,
          mentions: currentMentions.length > 0 ? currentMentions : undefined,
          replyToId: currentReplyTo?.id,
          replyTo: currentReplyTo,
        });
      } catch (error) {
        const normalized = normalizeApiError(error);
        Toast.show({
          type: 'error',
          text1: 'Lỗi gửi tệp',
          text2: normalized.message || 'Không thể gửi tệp đính kèm, vui lòng thử lại.',
        });
      } finally {
        setIsUploading(false);
      }
    } else if (currentImages.length > 0) {
      setIsUploading(true);
      try {
        const uploadResults = await Promise.all(
          currentImages.map((uri, idx) =>
            uploadFile({
              uri,
              name: `chat-image-${idx}.jpg`,
              mimeType: 'image/jpeg',
              purpose: 'TASK_ATTACHMENT',
            })
          )
        );

        let fileUrl: string | undefined;
        let fileType: string | undefined;
        if (uploadResults.length === 1) {
          fileUrl = uploadResults[0].fileUrl;
          fileType = 'IMAGE';
        } else {
          fileUrl = JSON.stringify(uploadResults.map(r => r.fileUrl));
          fileType = 'IMAGE_ALBUM';
        }

        await sendMessage.mutateAsync({
          content: content || undefined,
          fileUrl,
          fileType,
          mentions: currentMentions.length > 0 ? currentMentions : undefined,
          replyToId: currentReplyTo?.id,
          replyTo: currentReplyTo,
        });
      } catch (error) {
        const normalized = normalizeApiError(error);
        Toast.show({
          type: 'error',
          text1: 'Lỗi gửi ảnh',
          text2: normalized.message || 'Không thể gửi ảnh, vui lòng thử lại.',
        });
      } finally {
        setIsUploading(false);
      }
    } else {
      sendMessage.mutate({
        content: content || undefined,
        mentions: currentMentions.length > 0 ? currentMentions : undefined,
        replyToId: currentReplyTo?.id,
        replyTo: currentReplyTo,
      });
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#102739' }}>
      <StatusBar barStyle="light-content" backgroundColor="#102739" translucent={false} />
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: '#FFFFFF' }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <View style={styles.chatContainer}>
          {/* Nền chủ đề / ảnh nền đoạn chat */}
          {roomBackgroundUrl ? (
            <ImageBackground
              source={{ uri: roomBackgroundUrl }}
              style={StyleSheet.absoluteFill}
              resizeMode="cover"
            >
              <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(255, 255, 255, 0.25)' }]} />
            </ImageBackground>
          ) : roomTheme.key !== 'default' ? (
            <LinearGradient
              colors={roomTheme.gradientColors}
              style={StyleSheet.absoluteFill}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
            />
          ) : null}

          {/* Watermark in chìm họ tên người dùng đặt ở lớp nền dưới cùng */}
          <ChatWatermark />

          {/* Header (Messenger Style: White on default theme, themed color when customized) */}
          {(() => {
            const isDefaultRoomTheme = roomTheme.key === 'default' && !roomBackgroundUrl;
            const headerFgColor = isDefaultRoomTheme ? '#0F172A' : '#FFFFFF';
            const headerSubColor = isDefaultRoomTheme ? '#64748B' : 'rgba(255,255,255,0.82)';
            const headerActionColor = isDefaultRoomTheme ? '#0084FF' : '#FFFFFF';
            const isOtherOnline =
              currentGroup?.type === 'DIRECT' && otherUserId
                ? getRoomUserPresence(otherUserId).isOnline
                : false;

            return (
              <View
                style={[
                  adminChatStyles.roomHeaderWrap,
                  { paddingTop: Math.max(insets.top, Platform.OS === 'ios' ? 44 : 20) + 6 },
                  isDefaultRoomTheme
                    ? {
                        backgroundColor: '#FFFFFF',
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: '#E2E8F0',
                      }
                    : { backgroundColor: roomTheme.accentColor },
                ]}
              >
                <StatusBar
                  barStyle={isDefaultRoomTheme ? 'dark-content' : 'light-content'}
                  backgroundColor={isDefaultRoomTheme ? '#FFFFFF' : roomTheme.accentColor}
                  translucent={false}
                />
                <TouchableOpacity
                  onPress={() => router.back()}
                  style={adminChatStyles.roomBackBtn}
                  hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                >
                  <MaterialCommunityIcons name="chevron-left" size={30} color={headerActionColor} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    setGroupInfoInitialTab('MAIN');
                    setShowGroupInfoModal(true);
                  }}
                  activeOpacity={0.75}
                  style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}
                >
                  <View style={[adminChatStyles.roomAvatarCircle, { position: 'relative', overflow: 'visible' }]}>
                    {otherUserAvatar ? (
                      <Image
                        source={{ uri: otherUserAvatar }}
                        style={{ width: 38, height: 38, borderRadius: 19 }}
                      />
                    ) : (currentGroup as any)?.avatarUrl ? (
                      <Image
                        source={{ uri: resolveImageUrl((currentGroup as any).avatarUrl) || undefined }}
                        style={{ width: 38, height: 38, borderRadius: 19 }}
                      />
                    ) : currentGroup?.type === 'DIRECT' ? (
                      <View
                        style={[
                          adminChatStyles.roomAvatarCircle,
                          {
                            marginRight: 0,
                            backgroundColor: getAvatarColor(
                              (decodeURIComponent(groupName || '') || currentGroup?.name || 'User').replace(
                                'NV000001',
                                'Admin',
                              ),
                            ).bg,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: '700',
                            color: getAvatarColor(
                              (decodeURIComponent(groupName || '') || currentGroup?.name || 'User').replace(
                                'NV000001',
                                'Admin',
                              ),
                            ).text,
                          }}
                        >
                          {getInitials(
                            (decodeURIComponent(groupName || '') || currentGroup?.name || 'User').replace(
                              'NV000001',
                              'Admin',
                            ),
                          )}
                        </Text>
                      </View>
                    ) : (
                      <MaterialCommunityIcons name="account-group" size={20} color="#102739" />
                    )}
                    {isOtherOnline && (
                      <View
                        style={{
                          position: 'absolute',
                          bottom: -1,
                          right: -1,
                          width: 12,
                          height: 12,
                          borderRadius: 6,
                          backgroundColor: '#22C55E',
                          borderWidth: 2,
                          borderColor: isDefaultRoomTheme ? '#FFFFFF' : roomTheme.accentColor,
                        }}
                      />
                    )}
                  </View>

                  <View style={adminChatStyles.roomHeaderInfo}>
                    <Text
                      style={[adminChatStyles.roomHeaderTitle, { color: headerFgColor }]}
                      numberOfLines={1}
                    >
                      {(decodeURIComponent(groupName || '') || currentGroup?.name || 'Nhóm chat').replace(
                        'NV000001',
                        'Admin',
                      )}
                    </Text>
                    {currentGroup?.type === 'DIRECT' && otherUserId ? (
                      <Text
                        style={[
                          adminChatStyles.roomHeaderSubtitle,
                          { color: headerSubColor },
                        ]}
                        numberOfLines={1}
                      >
                        {isOtherOnline
                          ? 'Đang hoạt động'
                          : formatRoomUserPresence(otherUserId) || `${sortedMessages.length} tin nhắn`}
                      </Text>
                    ) : (
                      (() => {
                        const memberCount = availableMembers.length || (currentGroup as any)?._count?.members || 0;
                        const onlineCount = availableMembers.filter((m: any) =>
                          getRoomUserPresence(m.id).isOnline,
                        ).length;
                        return (
                          <Text
                            style={[adminChatStyles.roomHeaderSubtitle, { color: headerSubColor }]}
                            numberOfLines={1}
                          >
                            {memberCount} thành viên{onlineCount > 0 ? ` • ${onlineCount} đang hoạt động` : ''}
                          </Text>
                        );
                      })()
                    )}
                  </View>
                </TouchableOpacity>

                <View style={adminChatStyles.roomHeaderRightActions}>
                  <TouchableOpacity
                    onPress={() => {
                      const targetUserId =
                        currentGroup?.otherUserId ||
                        (currentGroup?.type === 'DIRECT'
                          ? currentGroup?.members?.find((m: any) => m.userId !== user?.id)?.userId
                          : undefined);
                      if (currentGroup?.type === 'DIRECT' && targetUserId) {
                        initiateCall(
                          targetUserId,
                          currentGroup.name || 'Người dùng',
                          currentGroup.otherUserAvatar,
                        );
                      } else {
                        setIsCallModalVisible(true);
                      }
                    }}
                    style={adminChatStyles.roomActionIconBtn}
                    hitSlop={8}
                  >
                    <MaterialCommunityIcons name="phone" size={22} color={headerActionColor} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      setGroupInfoInitialTab('MAIN');
                      setShowGroupInfoModal(true);
                    }}
                    style={adminChatStyles.roomActionIconBtn}
                    hitSlop={8}
                  >
                    <MaterialCommunityIcons name="information" size={22} color={headerActionColor} />
                  </TouchableOpacity>
                </View>
              </View>
            );
          })()}

          <GroupInfoModal
            visible={showGroupInfoModal}
            onClose={() => setShowGroupInfoModal(false)}
            groupId={groupId}
            groupName={(decodeURIComponent(groupName || '') || currentGroup?.name || 'Nhóm chat').replace('NV000001', 'Admin')}
            groupType={currentGroup?.type}
            groupAvatarUrl={
              currentGroup?.type === 'DIRECT'
                ? otherUserAvatar || (currentGroup as any)?.avatarUrl
                : (currentGroup as any)?.avatarUrl
            }
            groupThemeKey={(currentGroup as any)?.themeKey}
            groupBackgroundUrl={(currentGroup as any)?.backgroundUrl}
            members={availableMembers}
            messages={sortedMessages}
            initialSubView={groupInfoInitialTab}
            onJumpToMessage={(msgId) => {
              const targetIndex = sortedMessages.findIndex((m: any) => m.id === msgId);
              if (targetIndex !== -1 && flatListRef.current) {
                try {
                  flatListRef.current.scrollToIndex({ index: targetIndex, animated: true, viewPosition: 0.5 });
                } catch {
                  try {
                    flatListRef.current.scrollToOffset({ offset: targetIndex * 70, animated: true });
                  } catch {}
                }
                setHighlightedMessageId(msgId);
                setTimeout(() => {
                  setHighlightedMessageId((prev) => (prev === msgId ? null : prev));
                }, 2000);
              }
            }}
          />

          {/* Pinned Message Banner */}
          {latestPinned && (
            <Pressable
              style={styles.pinnedBannerBar}
              onPress={() => {
                setGroupInfoInitialTab('PINNED');
                setShowGroupInfoModal(true);
              }}
            >
              <View style={styles.pinnedBannerIconWrap}>
                <MaterialCommunityIcons name="pin" size={16} color="#0084FF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.pinnedBannerTitle}>
                  Tin nhắn đã ghim{pinnedItems.length > 1 ? ` (${pinnedItems.length})` : ''}
                </Text>
                <Text style={styles.pinnedBannerPreview} numberOfLines={1}>
                  {latestPinned.sender?.profile?.fullName
                    ? `${latestPinned.sender.profile.fullName}: `
                    : ''}
                  {latestPinned.content || (latestPinned.fileType === 'IMAGE' ? '[Hình ảnh]' : '[Tệp đính kèm]')}
                </Text>
              </View>
              <Pressable
                hitSlop={10}
                onPress={(e) => {
                  e.stopPropagation?.();
                  togglePinMutation.mutate(latestPinned.id);
                }}
                style={{ padding: 4 }}
              >
                <MaterialCommunityIcons name="close" size={18} color="#94A3B8" />
              </Pressable>
            </Pressable>
          )}

          {/* Messages */}
          <FlatList
            ref={flatListRef}
            style={styles.messageList}
            contentContainerStyle={styles.messageListContent}
            data={sortedMessages}
            keyExtractor={(msg: any, index: number) => String(msg?.id || msg?._tempId || `msg-${index}`)}
            inverted
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            keyboardShouldPersistTaps="handled"
            refreshing={messages.isRefetching}
            onRefresh={() => void messages.refetch()}
            ItemSeparatorComponent={() => <View style={{ height: 2 }} />}
            renderItem={({ item: msg, index }) => {
              if (!msg) return null;
              const isMine = Boolean(user?.id && (msg.sender?.id === user.id || msg.senderId === user.id));
              const senderId = msg.sender?.id || msg.senderId;
              const senderName = msg.sender?.profile?.fullName ?? (msg.sender?.userCode === 'NV000001' ? 'Admin' : msg.sender?.userCode) ?? 'User';
              const isRecalled = msg.content === 'Tin nhắn đã bị thu hồi';

              const olderMsg = sortedMessages[index + 1];
              const newerMsg = sortedMessages[index - 1];
              const olderSenderId = olderMsg?.sender?.id || olderMsg?.senderId;
              const newerSenderId = newerMsg?.sender?.id || newerMsg?.senderId;
              const msgMs = msg?.createdAt ? new Date(msg.createdAt).getTime() : 0;
              const olderMs = olderMsg?.createdAt ? new Date(olderMsg.createdAt).getTime() : 0;
              const newerMs = newerMsg?.createdAt ? new Date(newerMsg.createdAt).getTime() : 0;

              const showTimeDivider =
                index === sortedMessages.length - 1 ||
                !olderMsg?.createdAt ||
                Math.abs(msgMs - olderMs) > 15 * 60 * 1000;

              const sameAsPrevOlder =
                !showTimeDivider &&
                olderSenderId === senderId &&
                Math.abs(msgMs - olderMs) < 5 * 60 * 1000;
              const sameAsNextNewer =
                Boolean(newerMsg) &&
                newerSenderId === senderId &&
                Math.abs(newerMs - msgMs) < 5 * 60 * 1000;

              const formatTimeDivider = (iso?: string) => {
                if (!iso) return '';
                const d = new Date(iso);
                if (Number.isNaN(d.getTime())) return '';
                const timeStr = d.toLocaleTimeString('vi-VN', {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                });
                const now = new Date();
                if (d.toDateString() === now.toDateString()) return timeStr;
                return `${timeStr} ${d.getDate()} THG ${d.getMonth() + 1}`;
              };

              if (isRecalled) {
                return (
                  <View style={{ width: '100%' }}>
                    {showTimeDivider && (
                      <View style={adminChatStyles.dateSeparatorWrap}>
                        <Text style={styles.messengerTimeDivider}>{formatTimeDivider(msg.createdAt)}</Text>
                      </View>
                    )}
                    <View style={[styles.messageRow, isMine && styles.messageRowMine, !sameAsPrevOlder && { marginTop: 6 }, Platform.OS === 'web' && { transform: [{ scaleY: -1 }] }]}>
                      {!isMine && (
                        !sameAsNextNewer ? (
                          <TouchableOpacity
                            activeOpacity={0.75}
                            onPress={() =>
                              senderId &&
                              handleOpenMemberProfile(
                                senderId,
                                senderName,
                                msg.sender?.profile?.avatarUrl,
                                msg.sender?.roles,
                              )
                            }
                            style={[styles.messageBubbleAvatar, { backgroundColor: '#DBEAFE' }]}
                          >
                            {msg.sender?.profile?.avatarUrl ? (
                              <Image
                                source={{
                                  uri:
                                    resolveImageUrl(msg.sender.profile.avatarUrl) ||
                                    msg.sender.profile.avatarUrl,
                                }}
                                style={{ width: '100%', height: '100%', borderRadius: 100 }}
                              />
                            ) : (
                              <Text style={[styles.messageBubbleAvatarText, { color: '#102739' }]}>
                                {getInitials(senderName || 'U')}
                              </Text>
                            )}
                          </TouchableOpacity>
                        ) : (
                          <View style={{ width: 28 }} />
                        )
                      )}
                      <View style={[styles.messageBubble, styles.recalledBubble, isMine ? styles.recalledBubbleMine : styles.recalledBubbleOther]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <MaterialCommunityIcons name="undo-variant" size={15} color="#94A3B8" />
                          <Text style={styles.recalledText}>Tin nhắn đã bị thu hồi</Text>
                        </View>
                      </View>
                    </View>
                  </View>
                );
              }

              const hasReactions = !!msg.reactions && typeof msg.reactions === 'object' && Object.keys(msg.reactions).length > 0;

              return (
                <View style={{ width: '100%' }}>
                  {showTimeDivider && (
                    <View style={adminChatStyles.dateSeparatorWrap}>
                      <Text style={styles.messengerTimeDivider}>{formatTimeDivider(msg.createdAt)}</Text>
                    </View>
                  )}
                  <Pressable
                    onLongPress={(e) => {
                      if (!msg.id?.startsWith('temp-')) {
                        const pageX = e.nativeEvent?.pageX ?? 0;
                        const pageY = e.nativeEvent?.pageY ?? 0;
                        setActiveActionMessage({
                          msg,
                          touchX: pageX,
                          touchY: pageY,
                          isMine,
                        });
                      }
                    }}
                    delayLongPress={250}
                  >
                    <View style={[
                      styles.messageRow,
                      isMine && styles.messageRowMine,
                      !sameAsPrevOlder && { marginTop: 6 },
                      hasReactions && { marginBottom: 12 },
                      Platform.OS === 'web' && { transform: [{ scaleY: -1 }] }
                    ]}>
                      {!isMine && (
                        !sameAsNextNewer ? (
                          <TouchableOpacity
                            activeOpacity={0.75}
                            onPress={() =>
                              senderId &&
                              handleOpenMemberProfile(
                                senderId,
                                senderName,
                                msg.sender?.profile?.avatarUrl,
                                msg.sender?.roles,
                              )
                            }
                            style={[styles.messageBubbleAvatar, { backgroundColor: '#DBEAFE' }]}
                          >
                            {msg.sender?.profile?.avatarUrl ? (
                              <Image
                                source={{
                                  uri:
                                    resolveImageUrl(msg.sender.profile.avatarUrl) ||
                                    msg.sender.profile.avatarUrl,
                                }}
                                style={{ width: '100%', height: '100%', borderRadius: 100 }}
                              />
                            ) : (
                              <Text style={[styles.messageBubbleAvatarText, { color: '#102739' }]}>
                                {getInitials(senderName || 'U')}
                              </Text>
                            )}
                          </TouchableOpacity>
                        ) : (
                          <View style={{ width: 28 }} />
                        )
                      )}
                  <View style={[
                    styles.messageBubble,
                    isMine
                      ? [
                          styles.messageBubbleMine,
                          { backgroundColor: roomTheme.myBubbleColor },
                          sameAsPrevOlder && { borderTopRightRadius: 6 },
                          sameAsNextNewer && { borderBottomRightRadius: 6 },
                        ]
                      : [
                          styles.messageBubbleOther,
                          sameAsPrevOlder && { borderTopLeftRadius: 6 },
                          sameAsNextNewer && { borderBottomLeftRadius: 6 },
                        ],
                    !!msg.replyTo && styles.messageBubbleWithReply,
                    msg.id === highlightedMessageId && (isMine ? styles.messageBubbleHighlightedMine : styles.messageBubbleHighlightedOther),
                    msg.fileUrl && msg.fileType === 'IMAGE' && !msg.content ? styles.messageBubbleImageOnly : {},
                    msg.fileType === 'IMAGE_ALBUM' || msg.content?.startsWith('LOTTIE_STICKER:') || msg.content?.startsWith('STATIC_STICKER:') || msg.content?.startsWith('GIPHY_STICKER:') ? { backgroundColor: 'transparent', padding: 0, elevation: 0, shadowOpacity: 0 } : {},
                    Boolean((msg as any)._hasError) && { opacity: 0.8 },
                    (msg as any)._status === 'sending' && { opacity: 0.7 },
                  ]}>
                    {!isMine && !sameAsPrevOlder && currentGroup?.type !== 'DIRECT' && !msg.content?.startsWith('LOTTIE_STICKER:') && !msg.content?.startsWith('STATIC_STICKER:') && !msg.content?.startsWith('GIPHY_STICKER:') && (
                      <Text style={[styles.messageSender, msg.fileUrl && msg.fileType === 'IMAGE' && !msg.content ? { paddingHorizontal: 16, paddingTop: 10 } : {}]}>{senderName}</Text>
                    )}

                    {/* Quoted Message (Reply Block - Zalo Style) */}
                    {!!msg.replyTo && (
                      <TouchableOpacity
                        activeOpacity={0.75}
                        onPress={() => {
                          if (msg.replyTo?.id && flatListRef.current) {
                            const targetIndex = sortedMessages.findIndex((m: any) => m.id === msg.replyTo.id);
                            if (targetIndex !== -1) {
                              try {
                                flatListRef.current.scrollToIndex({ index: targetIndex, animated: true, viewPosition: 0.5 });
                              } catch (e) {
                                try {
                                  flatListRef.current.scrollToOffset({ offset: targetIndex * 70, animated: true });
                                } catch (e2) {}
                              }
                              setHighlightedMessageId(msg.replyTo.id);
                              setTimeout(() => {
                                setHighlightedMessageId((prev) => (prev === msg.replyTo.id ? null : prev));
                              }, 2000);
                            }
                          }
                        }}
                        style={[
                          styles.quoteBlock,
                          isMine ? styles.quoteBlockMine : styles.quoteBlockOther
                        ]}
                      >
                        <View style={[styles.quoteIndicator, isMine ? styles.quoteIndicatorMine : styles.quoteIndicatorOther]} />
                        <View style={{ flex: 1, paddingLeft: 8, paddingRight: 4 }}>
                          <Text style={[styles.quoteSender, isMine ? styles.quoteSenderMine : styles.quoteSenderOther]} numberOfLines={1}>
                            {msg.replyTo.sender?.profile?.fullName || (msg.replyTo.sender?.userCode === 'NV000001' ? 'Admin' : msg.replyTo.sender?.userCode) || 'Người dùng'}
                          </Text>
                          <Text style={[styles.quoteText, isMine ? styles.quoteTextMine : styles.quoteTextOther]} numberOfLines={3}>
                            {msg.replyTo.content || (msg.replyTo.fileType === 'IMAGE' ? '[Hình ảnh]' : msg.replyTo.fileType === 'IMAGE_ALBUM' ? '[Bộ sưu tập ảnh]' : '[Tệp tin]')}
                          </Text>
                        </View>
                        {msg.replyTo.fileUrl && (msg.replyTo.fileType === 'IMAGE' || msg.replyTo.fileType === 'IMAGE_ALBUM') && (
                          <Image
                            source={{ uri: resolveImageUrl(msg.replyTo.fileType === 'IMAGE_ALBUM' ? (() => { try { return JSON.parse(msg.replyTo.fileUrl)[0]; } catch(e) { return msg.replyTo.fileUrl; } })() : msg.replyTo.fileUrl) || '' }}
                            style={styles.quoteThumb}
                          />
                        )}
                      </TouchableOpacity>
                    )}

                    {msg.fileUrl && (msg.fileType === 'IMAGE' || msg.fileType === 'IMAGE_ALBUM') && (
                      <View>
                        {msg.fileType === 'IMAGE_ALBUM' ? (() => {
                          let albumUrls: string[] = [];
                          try { albumUrls = JSON.parse(msg.fileUrl); } catch (e) {}
                          const topImage = albumUrls[0];
                          const totalCount = albumUrls.length;

                          return (
                            <View style={{ marginVertical: 6, alignItems: isMine ? 'flex-end' : 'flex-start' }}>
                              {/* Header Badge: X ảnh */}
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4, paddingHorizontal: 4 }}>
                                <MaterialCommunityIcons name="view-grid" size={14} color="#6B7280" />
                                <Text style={{ fontSize: 12, fontWeight: '700', color: '#6B7280' }}>
                                  {totalCount} ảnh
                                </Text>
                              </View>

                              {/* Stacked Album Deck Effect (Messenger Style) */}
                              <Pressable
                                onPress={() => setViewingAlbum(albumUrls)}
                                onLongPress={(e) => {
                                  if (!msg.id?.startsWith('temp-')) {
                                    const pageX = e.nativeEvent?.pageX ?? 0;
                                    const pageY = e.nativeEvent?.pageY ?? 0;
                                    setActiveActionMessage({
                                      msg,
                                      touchX: pageX,
                                      touchY: pageY,
                                      isMine,
                                    });
                                  }
                                }}
                                delayLongPress={250}
                                style={{ width: 170, height: 180, position: 'relative', marginTop: 6 }}
                              >
                                {/* Layer 3 (Bottom Stacked Card) */}
                                {totalCount >= 3 && (
                                  <View
                                    style={{
                                      position: 'absolute',
                                      top: -8,
                                      left: 14,
                                      width: 142,
                                      height: 155,
                                      borderRadius: 20,
                                      backgroundColor: '#D1D5DB',
                                      transform: [{ rotate: '-8deg' }],
                                      borderWidth: 2,
                                      borderColor: '#FFFFFF',
                                      opacity: 0.6,
                                    }}
                                  />
                                )}

                                {/* Layer 2 (Middle Stacked Card) */}
                                {totalCount >= 2 && (
                                  <View
                                    style={{
                                      position: 'absolute',
                                      top: -4,
                                      left: 8,
                                      width: 154,
                                      height: 165,
                                      borderRadius: 20,
                                      backgroundColor: '#E5E7EB',
                                      transform: [{ rotate: '6deg' }],
                                      borderWidth: 2,
                                      borderColor: '#FFFFFF',
                                      opacity: 0.85,
                                    }}
                                  />
                                )}

                                {/* Layer 1 (Main Front Top Card) */}
                                <View
                                  style={{
                                    width: 170,
                                    height: 180,
                                    borderRadius: 22,
                                    overflow: 'hidden',
                                    borderWidth: 3,
                                    borderColor: '#FFFFFF',
                                    backgroundColor: '#F3F4F6',
                                    shadowColor: '#000',
                                    shadowOffset: { width: 0, height: 4 },
                                    shadowOpacity: 0.2,
                                    shadowRadius: 6,
                                    elevation: 5,
                                  }}
                                >
                                  <Image
                                    source={{ uri: resolveImageUrl(topImage) || '' }}
                                    style={{ width: '100%', height: '100%' }}
                                    resizeMode="cover"
                                  />
                                </View>
                              </Pressable>
                            </View>
                          );
                        })() : (
                          <Pressable 
                            onPress={() => setViewingImage(resolveImageUrl(msg.fileUrl) || '')}
                            onLongPress={(e) => {
                              if (!msg.id?.startsWith('temp-')) {
                                const pageX = e.nativeEvent?.pageX ?? 0;
                                const pageY = e.nativeEvent?.pageY ?? 0;
                                setActiveActionMessage({
                                  msg,
                                  touchX: pageX,
                                  touchY: pageY,
                                  isMine,
                                });
                              }
                            }}
                            delayLongPress={250}
                          >
                            <Image
                              source={{ uri: resolveImageUrl(msg.fileUrl) || '' }}
                              style={[styles.messageImage, !msg.content ? styles.messageImageOnly : {}]}
                            />
                          </Pressable>
                        )}
                      </View>
                    )}
                    {msg.fileUrl && msg.fileType === 'AUDIO' && (
                      <VoiceMessageBubble
                        uri={resolveImageUrl(msg.fileUrl) || msg.fileUrl}
                        isMine={isMine}
                      />
                    )}
                    {msg.fileUrl &&
                      msg.fileType !== 'IMAGE' &&
                      msg.fileType !== 'IMAGE_ALBUM' &&
                      msg.fileType !== 'AUDIO' && (
                        <Pressable
                          style={styles.fileAttachmentCard}
                          onPress={() => {
                            const url = resolveImageUrl(msg.fileUrl);
                            if (url) void Linking.openURL(url);
                          }}
                        >
                          <View
                            style={[
                              styles.fileAttachmentIconBox,
                              isMine
                                ? { backgroundColor: 'rgba(255,255,255,0.18)' }
                                : { backgroundColor: '#EFF6FF' },
                            ]}
                          >
                            <MaterialCommunityIcons
                              name="file-document-outline"
                              size={22}
                              color={isMine ? '#FFFFFF' : '#2563EB'}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text
                              style={[
                                styles.fileAttachmentName,
                                isMine && { color: '#FFFFFF' },
                              ]}
                              numberOfLines={2}
                            >
                              {msg.fileName || 'Tệp đính kèm'}
                            </Text>
                            <Text
                              style={[
                                styles.fileAttachmentSub,
                                isMine && { color: 'rgba(255,255,255,0.75)' },
                              ]}
                            >
                              Nhấn để mở / tải xuống
                            </Text>
                          </View>
                        </Pressable>
                      )}
                    {!!msg.content && !msg.content.startsWith('LOTTIE_STICKER:') && !msg.content.startsWith('STATIC_STICKER:') && !msg.content.startsWith('GIPHY_STICKER:') && msg.fileType !== 'AUDIO' && (
                      <Text style={[
                        styles.messageText,
                        isMine && styles.messageTextMine,
                        msg.fileUrl && msg.fileType === 'IMAGE' ? { marginTop: 8 } : {}
                      ]}>
                        {msg.content}
                      </Text>
                    )}
                    {!!msg.content && msg.content.startsWith('LOTTIE_STICKER:') && (
                      <LottieView
                        autoPlay
                        loop
                        style={{ width: 120, height: 120 }}
                        source={{ uri: msg.content.replace('LOTTIE_STICKER:', '') }}
                      />
                    )}
                    {!!msg.content && (msg.content.startsWith('STATIC_STICKER:') || msg.content.startsWith('GIPHY_STICKER:')) && (
                      <Image
                        source={{ uri: msg.content.replace('STATIC_STICKER:', '').replace('GIPHY_STICKER:', '').replace(/^http:/, 'https:') }}
                        style={{ width: 120, height: 120 }}
                        resizeMode="contain"
                      />
                    )}
                    {msg.fileUrl && msg.fileType === 'IMAGE' && !msg.content ? (
                      <View style={{ position: 'absolute', bottom: 8, left: 10, backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 10 }}>
                        <Text style={{ fontSize: 10, color: '#fff', fontWeight: '600' }}>
                          {new Date(msg.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false })}
                        </Text>
                      </View>
                    ) : null}

                    {/* Floating Reaction Badge attached to bubble */}
                    {!!msg.reactions && typeof msg.reactions === 'object' && Object.keys(msg.reactions).length > 0 && (() => {
                      const reactionMap: Record<string, number> = {};
                      let total = 0;
                      Object.values(msg.reactions).forEach((emoji: any) => {
                        if (typeof emoji === 'string') {
                          reactionMap[emoji] = (reactionMap[emoji] || 0) + 1;
                          total += 1;
                        }
                      });
                      const uniqueEmojis = Object.keys(reactionMap);
                      if (uniqueEmojis.length === 0) return null;

                      return (
                        <TouchableOpacity
                          activeOpacity={0.8}
                          onPress={() => {
                            if (!msg.id?.startsWith('temp-')) {
                              setDetailMessage(msg);
                              setDetailTab('reactions');
                              setSelectedReactionFilter('ALL');
                            }
                          }}
                          style={[
                            styles.messageReactionBadge,
                            isMine ? styles.messageReactionBadgeMine : styles.messageReactionBadgeOther,
                          ]}
                        >
                          <Text style={styles.messageReactionBadgeText}>
                            {uniqueEmojis.slice(0, 3).join('')}{total > 1 ? ` ${total}` : ''}
                          </Text>
                        </TouchableOpacity>
                      );
                    })()}
                  </View>
                  {isMine && Boolean((msg as any)._hasError) && (
                    <TouchableOpacity
                      activeOpacity={0.7}
                      style={{ alignSelf: 'center', padding: 4 }}
                      onPress={() => handleRetryMessage(msg)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="alert-circle" size={20} color="#EF4444" />
                    </TouchableOpacity>
                  )}
                </View>
              </Pressable>
            </View>
          );
        }}
          ListEmptyComponent={
              <View style={styles.emptyChat}>
                <MaterialCommunityIcons name="chat-outline" size={48} color={colors.muted} />
                <Text style={styles.emptyChatText}>Chưa có tin nhắn nào</Text>
                <Text style={styles.emptyChatSub}>Hãy bắt đầu cuộc trò chuyện!</Text>
              </View>
            }
          />

          {/* Mentions Popup (Messenger Style) */}
          {showMentions && filteredMentionItems.length > 0 && (
            <View style={styles.mentionListContainer}>
              <FlatList
                data={filteredMentionItems}
                keyExtractor={(e) => e.id}
                style={{ maxHeight: 242 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item, index }) => {
                  const avatarUri = item.avatarUrl ? resolveImageUrl(item.avatarUrl) : null;
                  const isLast = index === filteredMentionItems.length - 1;
                  return (
                    <Pressable
                      style={({ pressed }) => [
                        styles.mentionItem,
                        isLast && { borderBottomWidth: 0 },
                        pressed && { backgroundColor: '#F8FAFC' },
                      ]}
                      onPress={() => handleSelectMention(item)}
                    >
                      {item.isAll ? (
                        <View style={styles.mentionAllAvatar}>
                          <MaterialCommunityIcons name="account-group" size={19} color="#FFFFFF" />
                        </View>
                      ) : avatarUri ? (
                        <Image source={{ uri: avatarUri }} style={styles.mentionAvatarImage} />
                      ) : (
                        <View style={styles.mentionAvatar}>
                          <Text style={styles.mentionAvatarText}>
                            {getInitials(item.fullName ?? item.userCode)}
                          </Text>
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={styles.mentionName} numberOfLines={1}>
                          {item.isAll ? '@All' : (item.fullName ?? item.userCode)}
                        </Text>
                        {item.subtitle ? (
                          <Text style={styles.mentionSubtitle} numberOfLines={1}>
                            {item.subtitle}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                }}
              />
              <View style={styles.mentionFooterBar}>
                <View style={styles.mentionFooterTabActive}>
                  <Text style={styles.mentionFooterAtIcon}>@</Text>
                </View>
                <Pressable
                  style={styles.mentionFooterCloseBtn}
                  onPress={() => setShowMentions(false)}
                  hitSlop={8}
                >
                  <MaterialCommunityIcons name="close" size={16} color="#64748B" />
                </Pressable>
              </View>
            </View>
          )}

          {/* Reply Preview Bar Above Input */}
          {!!replyingMessage && (
            <View style={styles.replyPreviewBar}>
              <View style={styles.replyPreviewIndicator} />
              <View style={{ flex: 1, paddingLeft: 10, paddingRight: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <MaterialCommunityIcons name="reply" size={14} color="#2563EB" />
                  <Text style={styles.replyPreviewSender} numberOfLines={1}>
                    Đang trả lời {replyingMessage.sender?.profile?.fullName || (replyingMessage.sender?.userCode === 'NV000001' ? 'Admin' : replyingMessage.sender?.userCode) || 'Người dùng'}
                  </Text>
                </View>
                <Text style={styles.replyPreviewText} numberOfLines={1}>
                  {replyingMessage.content || (replyingMessage.fileType === 'IMAGE' ? '[Hình ảnh]' : replyingMessage.fileType === 'IMAGE_ALBUM' ? '[Bộ sưu tập ảnh]' : '[Tệp tin]')}
                </Text>
              </View>
              {replyingMessage.fileUrl && (replyingMessage.fileType === 'IMAGE' || replyingMessage.fileType === 'IMAGE_ALBUM') && (
                <Image
                  source={{ uri: resolveImageUrl(replyingMessage.fileType === 'IMAGE_ALBUM' ? (() => { try { return JSON.parse(replyingMessage.fileUrl)[0]; } catch(e) { return replyingMessage.fileUrl; } })() : replyingMessage.fileUrl) || '' }}
                  style={styles.replyPreviewThumb}
                />
              )}
              <TouchableOpacity onPress={() => setReplyingMessage(null)} style={styles.replyPreviewCloseBtn}>
                <MaterialCommunityIcons name="close-circle" size={20} color="#94A3B8" />
              </TouchableOpacity>
            </View>
          )}

          {/* Selected Images Preview Bar Above Input */}
          {selectedImages.length > 0 && (
            <View style={{ backgroundColor: '#F9FAFB', paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#E5E7EB' }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, alignItems: 'center' }}>
                {selectedImages.map((uri, idx) => (
                  <View key={idx} style={{ width: 64, height: 64, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#D1D5DB', position: 'relative' }}>
                    <Image source={{ uri }} style={{ width: '100%', height: '100%' }} />
                    <Pressable
                      style={{
                        position: 'absolute',
                        top: 4,
                        right: 4,
                        backgroundColor: 'rgba(0,0,0,0.6)',
                        borderRadius: 10,
                        width: 18,
                        height: 18,
                        justifyContent: 'center',
                        alignItems: 'center',
                      }}
                      onPress={() => setSelectedImages(prev => prev.filter((_, i) => i !== idx))}
                    >
                      <MaterialCommunityIcons name="close" size={12} color="#fff" />
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            </View>
          )}

          {/* Selected Document Preview Bar Above Input */}
          {selectedFile && (
            <View
              style={{
                backgroundColor: '#F9FAFB',
                paddingHorizontal: 16,
                paddingVertical: 8,
                borderTopWidth: 1,
                borderTopColor: '#E5E7EB',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  backgroundColor: '#EFF6FF',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <MaterialCommunityIcons name="file-document-outline" size={20} color="#2563EB" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13.5, fontWeight: '600', color: '#0F172A' }} numberOfLines={1}>
                  {selectedFile.name}
                </Text>
                {selectedFile.size ? (
                  <Text style={{ fontSize: 11.5, color: '#64748B' }}>
                    {selectedFile.size >= 1024 * 1024
                      ? `${(selectedFile.size / (1024 * 1024)).toFixed(1)} MB`
                      : `${Math.max(1, Math.round(selectedFile.size / 1024))} KB`}
                  </Text>
                ) : null}
              </View>
              <Pressable onPress={() => setSelectedFile(null)} hitSlop={8}>
                <MaterialCommunityIcons name="close-circle" size={20} color="#94A3B8" />
              </Pressable>
            </View>
          )}

          {/* Input */}
          <Animated.View style={[styles.chatInputRow, { paddingBottom: inputBottomPadding }]}>
            {isRecording ? (
              <View style={styles.recordingRow}>
                {/* Trash Button to Discard */}
                <TouchableOpacity
                  onPress={stopAndDiscardRecording}
                  style={styles.recordingTrashBtn}
                >
                  <MaterialCommunityIcons name="trash-can-outline" size={22} color="#EF4444" />
                </TouchableOpacity>

                {/* Pulsing indicator + Duration timer */}
                <View style={styles.recordingStatusWrap}>
                  <View style={styles.recordingDot} />
                  <Text style={styles.recordingDurationText}>
                    {Math.floor(recordingDuration / 60)}:{(recordingDuration % 60) < 10 ? '0' : ''}{recordingDuration % 60}
                  </Text>
                  <Text style={styles.recordingLabel}>Đang ghi âm...</Text>
                </View>

                {/* Send Voice Button */}
                <TouchableOpacity
                  onPress={stopAndSendRecording}
                  disabled={isUploadingVoice}
                  style={styles.recordingSendBtn}
                >
                  {isUploadingVoice ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <MaterialCommunityIcons name="send" size={20} color="#FFFFFF" />
                  )}
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <Pressable onPress={pickImage} style={styles.attachBtn}>
                  <MaterialCommunityIcons name="image" size={23} color="#0084FF" />
                </Pressable>
                <Pressable onPress={() => void pickDocument()} style={styles.attachBtn}>
                  <MaterialCommunityIcons name="paperclip" size={22} color="#0084FF" />
                </Pressable>
                <View style={styles.messengerInputPill}>
                  <TextInput
                    style={styles.messengerChatInput}
                    placeholder="Nhắn tin"
                    placeholderTextColor="#64748B"
                    value={text}
                    onChangeText={handleTextChange}
                    multiline
                    returnKeyType="send"
                    onSubmitEditing={handleSend}
                    blurOnSubmit={false}
                  />
                  <Pressable onPress={() => setIsStickerOpen(true)} hitSlop={8} style={{ paddingHorizontal: 6 }}>
                    <MaterialCommunityIcons name="emoticon-happy-outline" size={22} color="#0084FF" />
                  </Pressable>
                  {!(text.trim().length > 0 || selectedImages.length > 0 || Boolean(selectedFile)) && (
                    <TouchableOpacity onPress={startRecording} hitSlop={8} style={{ paddingRight: 4 }}>
                      <MaterialCommunityIcons name="microphone-outline" size={22} color="#0084FF" />
                    </TouchableOpacity>
                  )}
                </View>

                {text.trim().length > 0 || selectedImages.length > 0 || Boolean(selectedFile) ? (
                  <Pressable
                    style={[
                      styles.chatSendBtn,
                      { backgroundColor: roomTheme.accentColor || '#0084FF' },
                      isUploading && styles.chatSendBtnDisabled,
                    ]}
                    onPress={handleSend}
                    disabled={isUploading}
                  >
                    <MaterialCommunityIcons
                      name={isUploading ? 'loading' : 'send'}
                      size={19}
                      color="#fff"
                    />
                  </Pressable>
                ) : (
                  <TouchableOpacity
                    style={styles.messengerLikeBtn}
                    onPress={() =>
                      sendMessage.mutate({
                        content: '👍',
                      })
                    }
                  >
                    <MaterialCommunityIcons name="thumb-up" size={23} color="#0084FF" />
                  </TouchableOpacity>
                )}
              </>
            )}
          </Animated.View>
        </View>

        {/* Image Viewer Modal with Close & Download Buttons */}
        <ImageViewing
          images={viewingAlbum ? viewingAlbum.map(u => ({ uri: resolveImageUrl(u) || u })) : (viewingImage ? [{ uri: resolveImageUrl(viewingImage) || viewingImage }] : [])}
          imageIndex={0}
          visible={!!viewingImage || !!viewingAlbum}
          onRequestClose={() => { setViewingImage(null); setViewingAlbum(null); }}
          HeaderComponent={({ imageIndex }) => {
            const currentImg = viewingAlbum ? viewingAlbum[imageIndex] : viewingImage;
            const totalCount = viewingAlbum ? viewingAlbum.length : 1;
            return (
              <SafeAreaView edges={['top']} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 10 }}>
                <TouchableOpacity
                  style={styles.imageViewerDownloadBtn}
                  onPress={() => { setViewingImage(null); setViewingAlbum(null); }}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <MaterialCommunityIcons name="close" size={24} color="#FFFFFF" />
                </TouchableOpacity>

                {totalCount > 1 ? (
                  <View style={{ backgroundColor: 'rgba(0, 0, 0, 0.65)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 }}>
                    <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '600' }}>
                      {imageIndex + 1} / {totalCount}
                    </Text>
                  </View>
                ) : (
                  <View />
                )}

                <TouchableOpacity
                  style={styles.imageViewerDownloadBtn}
                  onPress={() => handleDownloadImage(currentImg || '')}
                  disabled={isDownloading}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <MaterialCommunityIcons name={isDownloading ? 'loading' : 'download'} size={22} color="#FFFFFF" />
                </TouchableOpacity>
              </SafeAreaView>
            );
          }}
        />

        {/* Floating Messenger Style Context Menu & Reaction Bar */}
        {(() => {
          if (!activeActionMessage) return null;
          const targetMsg = activeActionMessage?.msg || activeActionMessage;
          const isTargetMine = Boolean(
            activeActionMessage?.isMine ??
              (user?.id && (targetMsg?.sender?.id === user.id || targetMsg?.senderId === user.id))
          );

          const screenDim = Dimensions.get('window');
          const screenHeight = screenDim.height;
          const screenWidth = screenDim.width;
          const touchY = activeActionMessage?.touchY ?? screenHeight / 2;

          // Header time: e.g. "01:13" or "09:11"
          const msgTime = formatMessageTime(targetMsg?.createdAt);

          // Position calculation: keep menu comfortably on screen
          const topSafe = insets.top + 50;
          const bottomSafe = screenHeight - insets.bottom - 24;

          const hasImage = Boolean(
            targetMsg?.fileUrl &&
              (targetMsg?.fileType === 'IMAGE' || targetMsg?.fileType === 'IMAGE_ALBUM')
          );
          const hasText = Boolean(targetMsg?.content);
          const hasCopy = Boolean(
            hasText &&
              targetMsg.content !== 'Tin nhắn đã bị thu hồi' &&
              !targetMsg.content.startsWith('LOTTIE_STICKER:') &&
              !targetMsg.content.startsWith('STATIC_STICKER:') &&
              !targetMsg.content.startsWith('GIPHY_STICKER:')
          );

          // Dynamic calculation of bubble height
          let bubbleHeight = 44;
          if (hasImage && hasText) {
            bubbleHeight = 190;
          } else if (hasImage) {
            bubbleHeight = 145;
          } else if (hasText) {
            const lines = Math.min(4, Math.ceil((targetMsg.content?.length || 0) / 28));
            bubbleHeight = 36 + lines * 20;
          }

          // Dynamic calculation of menu card height (header + items + padding)
          const menuItemsCount = hasCopy ? 6 : 5;
          const menuCardHeight = menuItemsCount * 44 + 36;
          const reactionBarHeight = 56;
          const totalPopupHeight = reactionBarHeight + bubbleHeight + menuCardHeight + 16;

          // Adjust position so the entire popup stays strictly within [topSafe, bottomSafe]
          let reactionTop = touchY - 40;
          if (reactionTop + totalPopupHeight > bottomSafe) {
            reactionTop = bottomSafe - totalPopupHeight;
          }
          if (reactionTop < topSafe) {
            reactionTop = topSafe;
          }

          const maxMenuCardHeight = Math.max(180, bottomSafe - reactionTop - reactionBarHeight - bubbleHeight - 16);
          const quickEmojis = ['❤️', '😂', '😮', '😢', '😡', '👍'];

          return (
            <Modal
              visible={true}
              transparent={true}
              animationType="fade"
              onRequestClose={() => setActiveActionMessage(null)}
            >
              <Pressable
                style={styles.floatingActionBackdrop}
                onPress={() => setActiveActionMessage(null)}
              >
                <Pressable
                  style={[
                    styles.floatingContainer,
                    {
                      top: reactionTop,
                      [isTargetMine ? 'right' : 'left']: 16,
                      alignItems: isTargetMine ? 'flex-end' : 'flex-start',
                    },
                  ]}
                  onPress={(e) => e.stopPropagation?.()}
                >
                  {/* 1. Floating Quick Reactions Capsule */}
                  <View style={styles.messengerReactionBar}>
                    {quickEmojis.map((emoji) => {
                      const isCurrentEmoji =
                        targetMsg?.reactions &&
                        user?.id &&
                        targetMsg.reactions[user.id] === emoji;
                      return (
                        <TouchableOpacity
                          key={emoji}
                          style={[
                            styles.messengerReactionItem,
                            isCurrentEmoji && styles.messengerReactionItemActive,
                          ]}
                          onPress={() => {
                            setActiveActionMessage(null);
                            if (targetMsg?.id) {
                              reactMessageMutation.mutate({
                                messageId: targetMsg.id,
                                emoji,
                              });
                            }
                          }}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.messengerReactionEmoji}>{emoji}</Text>
                        </TouchableOpacity>
                      );
                    })}
                    {/* Plus Button for more emojis */}
                    <TouchableOpacity
                      style={styles.messengerPlusBtn}
                      onPress={() => {
                        setShowEmojiPickerModal(true);
                      }}
                      activeOpacity={0.7}
                    >
                      <Ionicons name="add" size={20} color="#4B5563" />
                    </TouchableOpacity>
                  </View>

                  {/* 2. Highlighted Message Bubble Preview */}
                  <View
                    style={[
                      styles.floatingBubblePreview,
                      isTargetMine ? styles.floatingBubbleMine : styles.floatingBubbleOther,
                    ]}
                  >
                    {targetMsg.fileUrl && (targetMsg.fileType === 'IMAGE' || targetMsg.fileType === 'IMAGE_ALBUM') && (
                      <Image
                        source={{
                          uri: resolveImageUrl(
                            targetMsg.fileType === 'IMAGE_ALBUM'
                              ? (() => {
                                  try {
                                    return JSON.parse(targetMsg.fileUrl)[0];
                                  } catch (e) {
                                    return targetMsg.fileUrl;
                                  }
                                })()
                              : targetMsg.fileUrl
                          ) || '',
                        }}
                        style={styles.floatingBubbleImage}
                        resizeMode="cover"
                      />
                    )}
                    {!!targetMsg.content && (
                      <Text
                        style={[
                          styles.floatingBubbleText,
                          isTargetMine ? styles.floatingBubbleTextMine : styles.floatingBubbleTextOther,
                        ]}
                        numberOfLines={4}
                      >
                        {targetMsg.content}
                      </Text>
                    )}
                  </View>

                  {/* 3. Floating Context Menu Card */}
                  <View style={[styles.messengerMenuCard, { maxHeight: maxMenuCardHeight }]}>
                    <ScrollView
                      showsVerticalScrollIndicator={false}
                      bounces={false}
                      contentContainerStyle={{ paddingVertical: 2 }}
                    >
                      {/* Timestamp Header */}
                      {!!msgTime && (
                        <Text style={styles.messengerMenuTime}>{msgTime}</Text>
                      )}

                      {/* Trả lời */}
                      <TouchableOpacity
                        style={styles.messengerMenuItem}
                        onPress={() => {
                          setActiveActionMessage(null);
                          setReplyingMessage(targetMsg);
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="arrow-undo-outline" size={20} color="#111827" style={styles.messengerMenuIcon} />
                        <Text style={styles.messengerMenuLabel}>Trả lời</Text>
                      </TouchableOpacity>

                      {/* Chuyển tiếp */}
                      <TouchableOpacity
                        style={styles.messengerMenuItem}
                        onPress={() => {
                          setActiveActionMessage(null);
                          setForwardMessageData(targetMsg);
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="paper-plane-outline" size={20} color="#111827" style={styles.messengerMenuIcon} />
                        <Text style={styles.messengerMenuLabel}>Chuyển tiếp</Text>
                      </TouchableOpacity>

                      {/* Ghim / Bỏ ghim tin nhắn */}
                      {targetMsg?.content !== 'Tin nhắn đã bị thu hồi' && !targetMsg?.id?.startsWith('temp-') && (() => {
                        const isPinned = pinnedItems.some((p: any) => p.id === targetMsg.id);
                        return (
                          <TouchableOpacity
                            style={styles.messengerMenuItem}
                            onPress={() => {
                              setActiveActionMessage(null);
                              togglePinMutation.mutate(targetMsg.id, {
                                onSuccess: () => {
                                  Toast.show({
                                    type: 'success',
                                    text1: isPinned ? 'Đã bỏ ghim tin nhắn' : 'Đã ghim tin nhắn',
                                  });
                                },
                              });
                            }}
                            activeOpacity={0.7}
                          >
                            <MaterialCommunityIcons
                              name={isPinned ? 'pin-off-outline' : 'pin-outline'}
                              size={20}
                              color={isPinned ? '#F59E0B' : '#111827'}
                              style={styles.messengerMenuIcon}
                            />
                            <Text style={styles.messengerMenuLabel}>
                              {isPinned ? 'Bỏ ghim tin nhắn' : 'Ghim tin nhắn'}
                            </Text>
                          </TouchableOpacity>
                        );
                      })()}

                      {/* Sao chép (nếu có nội dung) */}
                      {!!targetMsg?.content &&
                        targetMsg.content !== 'Tin nhắn đã bị thu hồi' &&
                        !targetMsg.content.startsWith('LOTTIE_STICKER:') &&
                        !targetMsg.content.startsWith('STATIC_STICKER:') &&
                        !targetMsg.content.startsWith('GIPHY_STICKER:') && (
                          <TouchableOpacity
                            style={styles.messengerMenuItem}
                            onPress={() => handleCopyText(targetMsg.content)}
                            activeOpacity={0.7}
                          >
                            <Ionicons name="copy-outline" size={20} color="#111827" style={styles.messengerMenuIcon} />
                            <Text style={styles.messengerMenuLabel}>Sao chép</Text>
                          </TouchableOpacity>
                        )}

                      {/* Xóa ở phía bạn */}
                      <TouchableOpacity
                        style={styles.messengerMenuItem}
                        onPress={() => handleDeleteForMe(targetMsg)}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="trash-outline" size={20} color="#111827" style={styles.messengerMenuIcon} />
                        <Text style={styles.messengerMenuLabel}>Xóa ở phía bạn</Text>
                      </TouchableOpacity>

                      {/* Dynamic Red Action: Báo cáo (đối phương) vs Thu hồi (của mình) */}
                      {isTargetMine ? (
                        targetMsg?.content !== 'Tin nhắn đã bị thu hồi' && (
                          <TouchableOpacity
                            style={styles.messengerMenuItem}
                            onPress={() => handleRecallMessage(targetMsg)}
                            activeOpacity={0.7}
                          >
                            <Ionicons name="arrow-undo-circle-outline" size={20} color="#EF4444" style={styles.messengerMenuIcon} />
                            <Text style={[styles.messengerMenuLabel, { color: '#EF4444', fontWeight: '500' }]}>Thu hồi</Text>
                          </TouchableOpacity>
                        )
                      ) : (
                        <TouchableOpacity
                          style={styles.messengerMenuItem}
                          onPress={() => handleReportMessage(targetMsg)}
                          activeOpacity={0.7}
                        >
                          <Ionicons name="chatbubble-ellipses-outline" size={20} color="#EF4444" style={styles.messengerMenuIcon} />
                          <Text style={[styles.messengerMenuLabel, { color: '#EF4444', fontWeight: '500' }]}>Báo cáo</Text>
                        </TouchableOpacity>
                      )}

                      {/* Khác > */}
                      <TouchableOpacity
                        style={styles.messengerMenuItem}
                        onPress={() => {
                          setActiveActionMessage(null);
                          setDetailMessage(targetMsg);
                          setDetailTab('reactions');
                          setSelectedReactionFilter('ALL');
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="ellipsis-horizontal" size={20} color="#111827" style={styles.messengerMenuIcon} />
                        <Text style={styles.messengerMenuLabel}>Khác</Text>
                        <Ionicons name="chevron-forward" size={16} color="#9CA3AF" />
                      </TouchableOpacity>
                    </ScrollView>
                  </View>
                </Pressable>
              </Pressable>
            </Modal>
          );
        })()}

        {/* Member Profile Quick Popup (Tap on avatar in chat) */}
        <Modal
          visible={Boolean(memberProfilePopup)}
          transparent
          animationType="fade"
          onRequestClose={() => setMemberProfilePopup(null)}
        >
          <Pressable
            style={styles.memberPopupBackdrop}
            onPress={() => setMemberProfilePopup(null)}
          >
            <Pressable style={styles.memberPopupCard} onPress={(e) => e.stopPropagation?.()}>
              {memberProfilePopup && (
                <>
                  <View style={styles.memberPopupAvatarWrap}>
                    {memberProfilePopup.avatarUrl && resolveImageUrl(memberProfilePopup.avatarUrl) ? (
                      <Image
                        source={{ uri: resolveImageUrl(memberProfilePopup.avatarUrl)! }}
                        style={styles.memberPopupAvatarImg}
                      />
                    ) : (
                      <View style={styles.memberPopupAvatarFallback}>
                        <Text style={styles.memberPopupAvatarInitials}>
                          {getInitials(memberProfilePopup.fullName)}
                        </Text>
                      </View>
                    )}
                    {getRoomUserPresence(memberProfilePopup.id).isOnline && (
                      <View style={styles.memberPopupOnlineDot} />
                    )}
                  </View>

                  <Text style={styles.memberPopupName}>{memberProfilePopup.fullName}</Text>

                  {(memberProfilePopup.position || memberProfilePopup.department) && (
                    <Text style={styles.memberPopupRole}>
                      {[memberProfilePopup.position, memberProfilePopup.department]
                        .filter(Boolean)
                        .join(' • ')}
                    </Text>
                  )}

                  {currentGroup?.type !== 'DIRECT' && (
                    <TouchableOpacity
                      style={[
                        styles.memberPopupMessageBtn,
                        openingDirectChat && { opacity: 0.6 },
                      ]}
                      activeOpacity={0.8}
                      disabled={openingDirectChat}
                      onPress={() => void handleStartDirectFromPopup(memberProfilePopup)}
                    >
                      {openingDirectChat ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <>
                          <MaterialCommunityIcons name="message-text" size={18} color="#FFFFFF" />
                          <Text style={styles.memberPopupMessageBtnText}>Nhắn tin</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  )}
                </>
              )}
            </Pressable>
          </Pressable>
        </Modal>

        {/* Forward Message Modal */}
        <Modal
          visible={!!forwardMessageData}
          transparent={true}
          animationType="slide"
          onRequestClose={() => setForwardMessageData(null)}
        >
          <Pressable style={styles.actionModalBackdrop} onPress={() => setForwardMessageData(null)}>
            <Pressable style={styles.forwardModalCard} onPress={(e) => e.stopPropagation?.()}>
              <View style={styles.forwardModalHeader}>
                <Text style={styles.forwardModalTitle}>Chuyển tiếp tin nhắn</Text>
                <TouchableOpacity onPress={() => setForwardMessageData(null)} style={{ padding: 4 }}>
                  <MaterialCommunityIcons name="close" size={22} color="#64748B" />
                </TouchableOpacity>
              </View>

              <ScrollView style={{ maxHeight: 380 }}>
                {myList.filter((g: any) => g.id !== groupId).map((item: any) => {
                  const targetName = item.name || (item.type === 'DIRECT' ? 'Trò chuyện cá nhân' : 'Nhóm chat');
                  return (
                    <TouchableOpacity
                      key={item.id}
                      style={styles.forwardGroupItem}
                      onPress={() => handleForwardToGroup(item.id, targetName)}
                      disabled={isForwarding}
                    >
                      <View style={styles.forwardGroupAvatar}>
                        <Text style={styles.forwardGroupAvatarText}>{getInitials(targetName)}</Text>
                      </View>
                      <Text style={styles.forwardGroupName} numberOfLines={1}>
                        {targetName}
                      </Text>
                      <View style={styles.forwardSendBtn}>
                        <Text style={styles.forwardSendBtnText}>Gửi</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
                {myList.filter((g: any) => g.id !== groupId).length === 0 && (
                  <View style={{ padding: 24, alignItems: 'center' }}>
                    <Text style={{ color: '#94A3B8', fontSize: 14 }}>Chưa có cuộc trò chuyện khác để chuyển tiếp</Text>
                  </View>
                )}
              </ScrollView>
            </Pressable>
          </Pressable>
        </Modal>

        {/* Extended Emoji Picker Modal (+) */}
        <Modal
          visible={showEmojiPickerModal}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setShowEmojiPickerModal(false)}
        >
          <Pressable style={styles.actionModalBackdrop} onPress={() => setShowEmojiPickerModal(false)}>
            <Pressable style={styles.emojiPickerCard} onPress={(e) => e.stopPropagation?.()}>
              <View style={styles.emojiPickerHeader}>
                <Text style={styles.emojiPickerTitle}>Biểu tượng cảm xúc</Text>
                <TouchableOpacity onPress={() => setShowEmojiPickerModal(false)} style={{ padding: 4 }}>
                  <MaterialCommunityIcons name="close" size={22} color="#64748B" />
                </TouchableOpacity>
              </View>
              <View style={styles.emojiGrid}>
                {[
                  '🔥', '🎉', '🙏', '👏', '🥰', '🤩',
                  '🥳', '💯', '👀', '💪', '✨', '💔',
                  '🤔', '🤝', '🙌', '😴', '🚀', '😍',
                  '😎', '🤤', '🙄', '😇', '🤫', '💩'
                ].map((em) => (
                  <TouchableOpacity
                    key={em}
                    style={styles.emojiGridItem}
                    onPress={() => {
                      const msg = activeActionMessage?.msg || activeActionMessage;
                      setShowEmojiPickerModal(false);
                      setActiveActionMessage(null);
                      if (msg?.id) {
                        reactMessageMutation.mutate({ messageId: msg.id, emoji: em });
                      }
                    }}
                  >
                    <Text style={styles.emojiGridText}>{em}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </Pressable>
          </Pressable>
        </Modal>

        {/* Message Reaction & Seen Details Modal (Zalo Style) */}
        <Modal
          visible={!!detailMessage}
          transparent={true}
          animationType="slide"
          onRequestClose={() => setDetailMessage(null)}
        >
          <View style={styles.detailModalBackdrop}>
            <View style={styles.detailModalCard}>
              {/* Header */}
              <View style={styles.detailModalHeader}>
                <Text style={styles.detailModalTitle}>Chi tiết tin nhắn</Text>
                <TouchableOpacity onPress={() => setDetailMessage(null)} style={{ padding: 4 }}>
                  <MaterialCommunityIcons name="close" size={22} color="#64748B" />
                </TouchableOpacity>
              </View>

              {/* Segmented Tab: Cảm xúc vs Đã xem */}
              <View style={styles.detailSegmentedBar}>
                <TouchableOpacity
                  style={[styles.detailSegmentTab, detailTab === 'reactions' && styles.detailSegmentTabActive]}
                  onPress={() => setDetailTab('reactions')}
                >
                  <Text style={[styles.detailSegmentTabText, detailTab === 'reactions' && styles.detailSegmentTabTextActive]}>
                    Cảm xúc ({detailMessage?.reactions ? Object.keys(detailMessage.reactions).length : 0})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.detailSegmentTab, detailTab === 'seen' && styles.detailSegmentTabActive]}
                  onPress={() => setDetailTab('seen')}
                >
                  <Text style={[styles.detailSegmentTabText, detailTab === 'seen' && styles.detailSegmentTabTextActive]}>
                    Đã xem ({seenDetailsQuery.data?.length || 0})
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Tab 1: Reactions */}
              {detailTab === 'reactions' && (
                <View style={{ flex: 1 }}>
                  {/* Reaction filter tabs */}
                  {(() => {
                    const reactionCounts: Record<string, number> = {};
                    let total = 0;
                    if (detailMessage?.reactions) {
                      Object.values(detailMessage.reactions).forEach((emoji: any) => {
                        if (typeof emoji === 'string') {
                          reactionCounts[emoji] = (reactionCounts[emoji] || 0) + 1;
                          total += 1;
                        }
                      });
                    }
                    const availableEmojis = Object.keys(reactionCounts);

                    return (
                      <View style={styles.detailFilterBar}>
                        <TouchableOpacity
                          style={[styles.detailFilterPill, selectedReactionFilter === 'ALL' && styles.detailFilterPillActive]}
                          onPress={() => setSelectedReactionFilter('ALL')}
                        >
                          <Text style={[styles.detailFilterPillText, selectedReactionFilter === 'ALL' && styles.detailFilterPillTextActive]}>
                            Tất cả {total}
                          </Text>
                        </TouchableOpacity>
                        {availableEmojis.map((emoji) => (
                          <TouchableOpacity
                            key={emoji}
                            style={[styles.detailFilterPill, selectedReactionFilter === emoji && styles.detailFilterPillActive]}
                            onPress={() => setSelectedReactionFilter(emoji)}
                          >
                            <Text style={[styles.detailFilterPillText, selectedReactionFilter === emoji && styles.detailFilterPillTextActive]}>
                              {emoji} {reactionCounts[emoji]}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    );
                  })()}

                  {/* List of reacted users */}
                  {reactionDetailsQuery.isLoading ? (
                    <View style={{ padding: 40, alignItems: 'center' }}>
                      <ActivityIndicator size="small" color="#2563EB" />
                    </View>
                  ) : (() => {
                    const list = (reactionDetailsQuery.data || []).filter((item: any) =>
                      selectedReactionFilter === 'ALL' || item.emoji === selectedReactionFilter
                    );

                    if (list.length === 0) {
                      return (
                        <View style={{ padding: 40, alignItems: 'center' }}>
                          <Text style={{ fontSize: 14, color: '#94A3B8' }}>Chưa có cảm xúc nào</Text>
                        </View>
                      );
                    }

                    return (
                      <FlatList
                        data={list}
                        keyExtractor={(item: any) => item.user.id}
                        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
                        ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: '#F1F5F9', marginVertical: 6 }} />}
                        renderItem={({ item }: { item: any }) => (
                          <View style={styles.detailUserRow}>
                            <View style={styles.detailUserAvatar}>
                              {item.user.avatarUrl ? (
                                <Image source={{ uri: item.user.avatarUrl }} style={{ width: '100%', height: '100%', borderRadius: 20 }} />
                              ) : (
                                <Text style={styles.detailUserAvatarText}>{getInitials(item.user.fullName)}</Text>
                              )}
                            </View>
                            <View style={{ flex: 1, marginLeft: 12 }}>
                              <Text style={styles.detailUserName}>{item.user.fullName}</Text>
                              <Text style={styles.detailUserCode}>{item.user.userCode}</Text>
                            </View>
                            <Text style={{ fontSize: 24 }}>{item.emoji}</Text>
                          </View>
                        )}
                      />
                    );
                  })()}
                </View>
              )}

              {/* Tab 2: Seen by */}
              {detailTab === 'seen' && (
                <View style={{ flex: 1 }}>
                  {seenDetailsQuery.isLoading ? (
                    <View style={{ padding: 40, alignItems: 'center' }}>
                      <ActivityIndicator size="small" color="#2563EB" />
                    </View>
                  ) : (seenDetailsQuery.data || []).length === 0 ? (
                    <View style={{ padding: 40, alignItems: 'center' }}>
                      <Text style={{ fontSize: 14, color: '#94A3B8' }}>Chưa có ai xem tin nhắn này</Text>
                    </View>
                  ) : (
                    <FlatList
                      data={seenDetailsQuery.data || []}
                      keyExtractor={(item: any) => item.user.id}
                      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
                      ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: '#F1F5F9', marginVertical: 6 }} />}
                      renderItem={({ item }: { item: any }) => (
                        <View style={styles.detailUserRow}>
                          <View style={styles.detailUserAvatar}>
                            {item.user.avatarUrl ? (
                              <Image source={{ uri: item.user.avatarUrl }} style={{ width: '100%', height: '100%', borderRadius: 20 }} />
                            ) : (
                              <Text style={styles.detailUserAvatarText}>{getInitials(item.user.fullName)}</Text>
                            )}
                          </View>
                          <View style={{ flex: 1, marginLeft: 12 }}>
                            <Text style={styles.detailUserName}>{item.user.fullName}</Text>
                            <Text style={styles.detailUserCode}>{item.user.userCode}</Text>
                          </View>
                          {!!item.readAt && (
                            <Text style={{ fontSize: 12, color: '#94A3B8' }}>{timeAgo(item.readAt)}</Text>
                          )}
                        </View>
                      )}
                    />
                  )}
                </View>
              )}
            </View>
          </View>
        </Modal>

        {/* Sticker Modal */}
        <StickerPickerModal
          visible={isStickerOpen}
          onClose={() => setIsStickerOpen(false)}
          onSelectSticker={handleSendSticker}
        />

        {/* Call User Selection Modal */}
        <Modal visible={isCallModalVisible} transparent={true} animationType="slide" onRequestClose={() => setIsCallModalVisible(false)}>
          <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' }}>
            <View style={{ backgroundColor: '#fff', height: '60%', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#102739' }}>Chọn người để gọi</Text>
                <TouchableOpacity onPress={() => setIsCallModalVisible(false)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                  <MaterialCommunityIcons name="close" size={24} color="#666" />
                </TouchableOpacity>
              </View>
              <FlatList
                data={callCandidates}
                keyExtractor={(item: any) => item.id}
                showsVerticalScrollIndicator={false}
                ListEmptyComponent={
                  <View style={{ paddingVertical: 40, alignItems: 'center', justifyContent: 'center' }}>
                    <MaterialCommunityIcons name="account-off-outline" size={48} color="#D1D5DB" />
                    <Text style={{ marginTop: 12, color: '#6B7280', fontSize: 14, textAlign: 'center' }}>
                      {groupMembersQuery.isLoading ? 'Đang tải danh sách thành viên...' : 'Không tìm thấy thành viên nào khác trong nhóm để gọi'}
                    </Text>
                  </View>
                }
                renderItem={({ item }) => {
                  const displayName = item.fullName ?? item.userCode ?? 'Người dùng';
                  const avatar = item.avatarUrl;
                  return (
                    <TouchableOpacity
                      style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }}
                      onPress={() => {
                        setIsCallModalVisible(false);
                        initiateCall(item.id, displayName, avatar);
                      }}
                    >
                      {avatar ? (
                        <Image source={{ uri: resolveImageUrl(avatar) || avatar }} style={{ width: 44, height: 44, borderRadius: 22, marginRight: 12 }} />
                      ) : (
                        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#3B82F6', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
                          <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 16 }}>{getInitials(displayName)}</Text>
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 16, fontWeight: '600', color: '#102739' }}>{displayName}</Text>
                        {item.userCode ? (
                          <Text style={{ fontSize: 12, color: '#6B7280', marginTop: 2 }}>{item.userCode}</Text>
                        ) : null}
                      </View>
                      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: '#ECFDF5', alignItems: 'center', justifyContent: 'center' }}>
                        <MaterialCommunityIcons name="phone" size={20} color="#10B981" />
                      </View>
                    </TouchableOpacity>
                  );
                }}
              />
            </View>
          </View>
        </Modal>

        {/* ── Room Options Menu Modal (Movie Legend) ── */}
        <Modal
          visible={isRoomMenuVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setRoomMenuVisible(false)}
        >
          <TouchableOpacity
            style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}
            activeOpacity={1}
            onPress={() => setRoomMenuVisible(false)}
          >
            <View style={{ backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20 }}>
              <View style={{ width: 40, height: 4, backgroundColor: '#CBD5E1', borderRadius: 2, alignSelf: 'center', marginBottom: 16 }} />
              <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A', marginBottom: 12 }}>Tùy chọn nhóm chat</Text>

              {/* Gọi điện */}
              <TouchableOpacity
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' }}
                onPress={() => {
                  setRoomMenuVisible(false);
                  const targetUserId = currentGroup?.otherUserId || (currentGroup?.type === 'DIRECT' ? currentGroup?.members?.find((m: any) => m.userId !== user?.id)?.userId : undefined);
                  if (currentGroup?.type === 'DIRECT' && targetUserId) {
                    initiateCall(targetUserId, currentGroup.name || 'Người dùng', currentGroup.otherUserAvatar);
                  } else {
                    setIsCallModalVisible(true);
                  }
                }}
              >
                <MaterialCommunityIcons name="phone" size={22} color="#15803D" />
                <Text style={{ fontSize: 15, fontWeight: '600', color: '#0F172A' }}>Gọi điện</Text>
              </TouchableOpacity>

              {/* Xóa đoạn chat / Xóa nhóm chat */}
              {(currentGroup?.type === 'DIRECT' || user?.roles?.includes('ADMIN')) && (
                <TouchableOpacity
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' }}
                  onPress={() => {
                    setRoomMenuVisible(false);
                    showConfirm({
                      title: currentGroup?.type === 'DIRECT' ? 'Xóa đoạn chat' : 'Xác nhận xóa nhóm',
                      message: currentGroup?.type === 'DIRECT'
                        ? 'Bạn có chắc chắn muốn xóa đoạn chat này? Lịch sử cuộc trò chuyện phía bạn sẽ bị xóa và không thể khôi phục.'
                        : 'Bạn có chắc chắn muốn xóa nhóm chat này không? Mọi tin nhắn sẽ bị xóa vĩnh viễn.',
                      confirmLabel: 'Xóa',
                      onConfirm: () => {
                        deleteConversationMutation.mutate(groupId, {
                          onSuccess: () => {
                            showAlert('Thành công', currentGroup?.type === 'DIRECT' ? 'Đã xóa đoạn chat.' : 'Đã xóa nhóm chat.');
                            router.back();
                          },
                          onError: (err) => {
                            showAlert('Lỗi', normalizeApiError(err).message || 'Không thể xóa đoạn chat');
                          },
                        });
                      },
                    });
                  }}
                >
                  <MaterialCommunityIcons name="trash-can-outline" size={22} color="#DC2626" />
                  <Text style={{ fontSize: 15, fontWeight: '600', color: '#DC2626' }}>
                    {currentGroup?.type === 'DIRECT' ? 'Xóa đoạn chat' : 'Xóa nhóm chat'}
                  </Text>
                </TouchableOpacity>
              )}

              {/* Đóng */}
              <TouchableOpacity
                style={{ marginTop: 12, paddingVertical: 14, borderRadius: 12, backgroundColor: '#F1F5F9', alignItems: 'center' }}
                onPress={() => setRoomMenuVisible(false)}
              >
                <Text style={{ fontSize: 15, fontWeight: '700', color: '#475569' }}>Đóng</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </Modal>

      </KeyboardAvoidingView>
    </View>
  );
}

const adminChatStyles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#102739',
  },
  headerWrap: {
    backgroundColor: '#102739',
    paddingHorizontal: 20,
    paddingBottom: 18,
    position: 'relative',
    overflow: 'hidden',
  },
  decorativeCurve: {
    position: 'absolute',
    top: -40,
    right: -40,
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 13,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.8)',
    marginTop: 2,
  },
  createGroupPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 7,
    gap: 4,
  },
  createGroupPillText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  curvedSheet: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
  },
  sheetScrollContent: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 110,
  },

  /* Section 1: Trưởng phòng (Messenger Stories / Active Contacts Style) */
  leadersSection: {
    marginBottom: 16,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.2,
  },
  onlineCountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 12,
    gap: 4,
  },
  onlineCountDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  onlineCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
  },
  seeAllLeadersText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#102739',
  },
  leaderHorizontalScroll: {
    paddingVertical: 4,
    gap: 14,
    alignItems: 'flex-start',
  },
  leaderBubbleItem: {
    alignItems: 'center',
    width: 68,
  },
  leaderAvatarWrap: {
    position: 'relative',
    marginBottom: 6,
  },
  leaderBubbleAvatar: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E2E8F0',
    borderWidth: 2,
    borderColor: '#E2E8F0',
  },
  leaderBubbleInitials: {
    fontSize: 17,
    fontWeight: '800',
  },
  activeOnlineDot: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#10B981',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
  },
  leaderBubbleLoadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.4)',
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaderBubbleName: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E293B',
    textAlign: 'center',
    width: '100%',
  },
  leaderBubbleDept: {
    fontSize: 10,
    fontWeight: '500',
    color: '#64748B',
    textAlign: 'center',
    marginTop: 1,
    width: '100%',
  },
  seeAllBubbleCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#F1F5F9',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },

  /* Leader list in modal */
  leaderModalItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    gap: 12,
  },
  leaderModalAvatarWrap: {
    position: 'relative',
  },
  leaderModalAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E2E8F0',
  },
  activeOnlineDotSmall: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#10B981',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  leaderChatPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#EFF6FF',
    borderRadius: 20,
  },
  leaderChatPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#102739',
  },
  leaderItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  leaderAvatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#DBEAFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaderAvatarInitials: {
    fontSize: 15,
    fontWeight: '800',
    color: '#102739',
  },
  leaderInfoWrap: {
    flex: 1,
  },
  leaderName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  leaderDept: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  leaderChatBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Section 2: Trò chuyện gần đây */
  recentSection: {
    marginTop: 16,
  },
  recentGroupList: {
    marginTop: 8,
  },
  recentGroupItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
    gap: 12,
  },
  recentGroupAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  recentGroupAvatarImg: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  recentGroupAvatarPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recentGroupAvatarInitials: {
    fontSize: 14,
    fontWeight: '700',
  },
  recentGroupOnlineDot: {
    position: 'absolute',
    bottom: -1,
    right: -1,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#22C55E',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  recentGroupInfo: {
    flex: 1,
  },
  recentGroupName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  recentGroupSub: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
  },
  unreadBadge: {
    backgroundColor: '#EF4444',
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  unreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  // Messenger List Screen Styles
  messengerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
    backgroundColor: '#FFFFFF',
  },
  messengerTitle: {
    fontSize: 27,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.4,
  },
  messengerHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  messengerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  messengerSearchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 14,
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
  },
  messengerSearchInput: {
    flex: 1,
    fontSize: 15,
    color: '#0F172A',
    paddingVertical: 0,
  },
  messengerStoriesRow: {
    paddingHorizontal: 16,
    gap: 14,
    paddingBottom: 14,
  },
  storyTile: {
    alignItems: 'center',
    width: 64,
  },
  storyAddCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  storyAvatarWrap: {
    position: 'relative',
    marginBottom: 6,
  },
  storyAvatarImg: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E2E8F0',
  },
  storyOnlineDot: {
    position: 'absolute',
    bottom: 1,
    right: 1,
    width: 15,
    height: 15,
    borderRadius: 7.5,
    backgroundColor: '#22C55E',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
  },
  storyName: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#334155',
    textAlign: 'center',
    width: '100%',
  },
  filterPillsRow: {
    paddingHorizontal: 16,
    gap: 8,
    paddingBottom: 10,
  },
  filterPillBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
  },
  filterPillBtnActive: {
    backgroundColor: '#E0F2FE',
  },
  filterPillText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#475569',
  },
  filterPillTextActive: {
    color: '#0084FF',
  },
  messengerListWrap: {
    paddingTop: 4,
  },
  messengerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingLeft: 8,
    paddingRight: 16,
    gap: 10,
  },
  unreadDotSlot: {
    width: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBlueDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#0084FF',
  },
  messengerAvatarBox: {
    width: 54,
    height: 54,
    borderRadius: 27,
    position: 'relative',
  },
  messengerAvatarImg: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#E2E8F0',
  },
  messengerAvatarPlaceholder: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  messengerOnlineDot: {
    position: 'absolute',
    bottom: 1,
    right: 1,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#22C55E',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
  },
  messengerRowTitle: {
    fontSize: 15.5,
    fontWeight: '600',
    color: '#0F172A',
  },
  messengerRowSub: {
    fontSize: 13.5,
    color: '#64748B',
    marginTop: 2,
  },
  messengerRightMeta: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 4,
    marginLeft: 4,
  },
  messengerTimeText: {
    fontSize: 12.5,
    color: '#94A3B8',
  },
  messengerUnreadPill: {
    backgroundColor: '#0084FF',
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Modal: Tạo nhóm chat */
  modalHeaderWrap: {
    backgroundColor: '#102739',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 16,
    position: 'relative',
    overflow: 'hidden',
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalBackBtn: {
    padding: 4,
    marginLeft: -4,
  },
  modalHeaderTextWrap: {
    flex: 1,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  modalSubtitle: {
    fontSize: 13,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.8)',
    marginTop: 2,
  },
  modalCurvedSheet: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
  },
  modalFormContent: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 20,
  },
  formGroup: {
    marginBottom: 16,
  },
  formLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
  },
  formInput: {
    height: 48,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  memberSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  selectedCountText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    gap: 8,
    backgroundColor: '#FFFFFF',
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    padding: 0,
  },
  deptDropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 44,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    marginVertical: 10,
    backgroundColor: '#FFFFFF',
  },
  deptDropdownText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
  },
  memberItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
    gap: 12,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  checkboxBoxSelected: {
    backgroundColor: '#102739',
    borderColor: '#102739',
  },
  memberAvatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberAvatarInitials: {
    fontSize: 13,
    fontWeight: '800',
    color: '#102739',
  },
  memberInfoWrap: {
    flex: 1,
  },
  memberName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  memberCodeDept: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  modalFixedFooter: {
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  createGroupSubmitBtn: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#102739',
    alignItems: 'center',
    justifyContent: 'center',
  },
  createGroupSubmitBtnDisabled: {
    backgroundColor: '#CBD5E1',
  },
  createGroupSubmitBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  createGroupHelperText: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 8,
  },

  /* Chat Room Top Header */
  roomHeaderWrap: {
    backgroundColor: '#102739',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 10,
    zIndex: 10,
    position: 'relative',
    overflow: 'hidden',
  },
  roomBackBtn: {
    padding: 4,
    marginLeft: -4,
  },
  roomAvatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomHeaderInfo: {
    flex: 1,
  },
  roomHeaderTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  roomHeaderSubtitle: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.8)',
    marginTop: 1,
  },
  roomHeaderRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  roomActionIconBtn: {
    padding: 6,
  },

  /* Date Separator Pill */
  dateSeparatorWrap: {
    alignItems: 'center',
    marginVertical: 10,
  },
  dateSeparatorPill: {
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
  },
  dateSeparatorText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#64748B',
  },
});

// ── Styles ──

const styles = StyleSheet.create({
  content: {
    gap: spacing.md,
    padding: spacing.lg,
    paddingBottom: 100,
  },
  groupList: {
    gap: spacing.sm,
  },
  groupCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: spacing.md,
    gap: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 3,
  },
  groupIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupInfo: {
    flex: 1,
  },
  groupName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  groupMeta: {
    fontSize: 13,
    color: colors.muted,
    marginTop: 2,
  },

  // Chat room
  chatContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    position: 'relative',
  },
  chatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    gap: 12,
    zIndex: 5,
    elevation: 3,
  },
  chatHeaderIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatHeaderInfo: {
    flex: 1,
  },
  chatHeaderName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  chatHeaderMeta: {
    fontSize: 12,
    color: colors.muted,
  },

  messageList: {
    flex: 1,
    backgroundColor: 'transparent',
    zIndex: 1,
  },
  messageListContent: {
    padding: spacing.md,
    flexGrow: 1,
  },

  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    zIndex: 2,
  },
  messageRowMine: {
    flexDirection: 'row-reverse',
  },

  messageBubbleAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  messageBubbleAvatarText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#102739',
  },

  messageBubble: {
    maxWidth: '75%',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
    zIndex: 2,
  },
  messageBubbleMine: {
    backgroundColor: '#0084FF',
  },
  messageBubbleOther: {
    backgroundColor: '#F1F5F9',
  },
  messengerTimeDivider: {
    fontSize: 12,
    fontWeight: '500',
    color: '#64748B',
    textAlign: 'center',
  },
  fileAttachmentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    paddingHorizontal: 4,
    minWidth: 190,
  },
  fileAttachmentIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileAttachmentName: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F172A',
  },
  fileAttachmentSub: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
  },

  messageSender: {
    fontSize: 12,
    fontWeight: '700',
    color: '#102739',
    marginBottom: 2,
  },
  messageText: {
    fontSize: 15,
    color: colors.text,
    lineHeight: 20,
  },
  messageTextMine: {
    color: '#fff',
  },
  messageTime: {
    fontSize: 10,
    color: colors.muted,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  messageTimeMine: {
    color: 'rgba(255,255,255,0.8)',
  },
  messageImage: {
    width: 200,
    height: 150,
    borderRadius: 8,
    marginBottom: spacing.xs,
  },
  messageBubbleImageOnly: {
    paddingHorizontal: 0,
    paddingVertical: 0,
    backgroundColor: 'transparent',
    borderBottomRightRadius: 16,
    borderBottomLeftRadius: 16,
    overflow: 'visible',
  },
  messageImageOnly: {
    width: 220,
    height: 220,
    borderRadius: 16,
    marginBottom: 0,
    overflow: 'hidden',
  },

  imageViewerContainer: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.9)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageViewerCloseBtn: {
    position: 'absolute',
    top: 40,
    right: 20,
    zIndex: 10,
    padding: 8,
  },
  imageViewerImage: {
    width: '100%',
    height: '80%',
  },

  emptyChat: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    gap: 8,
  },
  emptyChatText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.text,
  },
  emptyChatSub: {
    fontSize: 14,
    color: colors.muted,
  },

  // Input
  chatInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingTop: 8,
    backgroundColor: '#FFFFFF',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E2E8F0',
    zIndex: 5,
  },
  messengerInputPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 22,
    paddingLeft: 14,
    paddingRight: 8,
    minHeight: 40,
    maxHeight: 110,
  },
  messengerChatInput: {
    flex: 1,
    fontSize: 15,
    color: '#0F172A',
    paddingVertical: 8,
    textAlignVertical: 'center',
  },
  messengerLikeBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinnedBannerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
    zIndex: 4,
  },
  pinnedBannerIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinnedBannerTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0084FF',
  },
  pinnedBannerPreview: {
    fontSize: 13,
    color: '#334155',
    marginTop: 1,
  },
  memberPopupBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  memberPopupCard: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingVertical: 24,
    paddingHorizontal: 20,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 18,
    elevation: 10,
  },
  memberPopupAvatarWrap: {
    position: 'relative',
    marginBottom: 12,
  },
  memberPopupAvatarImg: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#E2E8F0',
  },
  memberPopupAvatarFallback: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#DBEAFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberPopupAvatarInitials: {
    fontSize: 26,
    fontWeight: '700',
    color: '#102739',
  },
  memberPopupOnlineDot: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#22C55E',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
  },
  memberPopupName: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    textAlign: 'center',
  },
  memberPopupRole: {
    fontSize: 13.5,
    color: '#64748B',
    marginTop: 4,
    textAlign: 'center',
  },
  memberPopupMessageBtn: {
    marginTop: 18,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0084FF',
    paddingVertical: 12,
    borderRadius: 14,
  },
  memberPopupMessageBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  chatInput: {
    backgroundColor: '#F1F5F9',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 15,
    color: colors.text,
    minHeight: 40,
    maxHeight: 120,
    textAlignVertical: 'center',
  },
  chatSendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#102739',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatSendBtnDisabled: {
    opacity: 0.5,
  },
  chatMicBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#102739',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordingRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF2F2',
    borderRadius: 24,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  recordingTrashBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FEE2E2',
    justifyContent: 'center',
    alignItems: 'center',
  },
  recordingStatusWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  recordingDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#EF4444',
  },
  recordingDurationText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#DC2626',
  },
  recordingLabel: {
    fontSize: 13,
    color: '#991B1B',
    fontWeight: '500',
  },
  recordingSendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#2563EB',
    justifyContent: 'center',
    alignItems: 'center',
  },
  attachBtn: {
    width: 36,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },
  imagePreviewContainer: {
    position: 'absolute',
    bottom: 70,
    left: spacing.md,
    zIndex: 10,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  imagePreview: {
    width: 80,
    height: 80,
    resizeMode: 'cover',
  },
  removeImageBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 10,
    padding: 2,
  },
  mentionListContainer: {
    position: 'absolute',
    bottom: 72,
    left: 12,
    right: 12,
    maxHeight: 296,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    zIndex: 30,
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 10,
  },
  mentionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  mentionText: {
    fontSize: 14,
    color: colors.text,
  },
  mentionAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  mentionAvatarImage: {
    width: 36,
    height: 36,
    borderRadius: 18,
    marginRight: 12,
    backgroundColor: '#E2E8F0',
  },
  mentionAllAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#102739',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  mentionAvatarText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#102739',
  },
  mentionName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
  },
  mentionSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  mentionFooterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: '#F8FAFC',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  mentionFooterTabActive: {
    flex: 1,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  mentionFooterAtIcon: {
    fontSize: 15,
    fontWeight: '800',
    color: '#102739',
  },
  mentionFooterCloseBtn: {
    width: 34,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EEF2F6',
  },
  // Recalled Message Styling
  recalledBubble: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderStyle: 'dashed',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  recalledBubbleMine: {
    backgroundColor: '#F8FAFC',
  },
  recalledBubbleOther: {
    backgroundColor: '#F1F5F9',
  },
  recalledText: {
    fontSize: 13,
    color: '#94A3B8',
    fontStyle: 'italic',
  },
  // Image Viewer Download Button
  imageViewerDownloadBtn: {
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Floating Messenger Style Context Menu Modal
  floatingActionBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.42)',
  },
  floatingContainer: {
    position: 'absolute',
    maxWidth: '85%',
  },
  messengerReactionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 30,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginBottom: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.16,
    shadowRadius: 10,
    elevation: 8,
    borderWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.05)',
  },
  messengerReactionItem: {
    paddingHorizontal: 5,
    paddingVertical: 3,
    borderRadius: 18,
  },
  messengerReactionItemActive: {
    backgroundColor: '#EEF2FF',
    transform: [{ scale: 1.15 }],
  },
  messengerReactionEmoji: {
    fontSize: 26,
  },
  messengerPlusBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F3F4F6',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 4,
  },
  floatingBubblePreview: {
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
    maxWidth: 260,
    marginBottom: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 4,
  },
  floatingBubbleMine: {
    backgroundColor: '#8B5CF6',
    alignSelf: 'flex-end',
    borderBottomRightRadius: 4,
  },
  floatingBubbleOther: {
    backgroundColor: '#F3F4F6',
    alignSelf: 'flex-start',
    borderBottomLeftRadius: 4,
  },
  floatingBubbleText: {
    fontSize: 15,
    lineHeight: 20,
  },
  floatingBubbleTextMine: {
    color: '#FFFFFF',
  },
  floatingBubbleTextOther: {
    color: '#111827',
  },
  floatingBubbleImage: {
    width: 180,
    height: 120,
    borderRadius: 12,
    marginBottom: 4,
  },
  messengerMenuCard: {
    width: 220,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 14,
    elevation: 10,
    borderWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.06)',
    paddingVertical: 6,
  },
  messengerMenuTime: {
    fontSize: 12,
    color: '#9CA3AF',
    fontWeight: '500',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
  },
  messengerMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  messengerMenuIcon: {
    width: 26,
    textAlign: 'center',
    marginRight: 12,
  },
  messengerMenuLabel: {
    flex: 1,
    fontSize: 15,
    color: '#111827',
    fontWeight: '400',
  },

  /* Forward & Extended Emoji Modals */
  forwardModalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '75%',
    paddingBottom: Platform.OS === 'ios' ? 36 : 24,
  },
  forwardModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  forwardModalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#111827',
  },
  forwardGroupItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#F3F4F6',
  },
  forwardGroupAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#E0E7FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  forwardGroupAvatarText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#4338CA',
  },
  forwardGroupName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#111827',
    flex: 1,
  },
  forwardSendBtn: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
  },
  forwardSendBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },

  /* Emoji Picker Grid Modal */
  emojiPickerCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: Platform.OS === 'ios' ? 36 : 24,
  },
  emojiPickerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  emojiPickerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111827',
  },
  emojiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  emojiGridItem: {
    width: '16.6%',
    aspectRatio: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 6,
  },
  emojiGridText: {
    fontSize: 28,
  },

  // Long-press Action Sheet Modal
  actionModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  actionModalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: Platform.OS === 'ios' ? 36 : 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 20,
  },
  reactionBar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingVertical: 8,
    backgroundColor: '#F8FAFC',
    borderRadius: 30,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  reactionItem: {
    padding: 6,
    borderRadius: 20,
  },
  reactionEmoji: {
    fontSize: 26,
  },
  actionModalDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginBottom: 6,
  },
  actionModalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 14,
  },
  actionModalIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionModalRowText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1E293B',
  },
  actionModalRowSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  reactionItemActive: {
    backgroundColor: '#E0F2FE',
    transform: [{ scale: 1.15 }],
  },
  messageReactionBadge: {
    position: 'absolute',
    bottom: -8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 3,
    elevation: 4,
    zIndex: 10,
  },
  messageReactionBadgeMine: {
    right: 8,
  },
  messageReactionBadgeOther: {
    right: 8,
  },
  messageReactionBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },

  messageBubbleWithReply: {
    minWidth: 190,
    maxWidth: '82%',
  },
  messageBubbleHighlightedMine: {
    borderColor: '#60A5FA',
    borderWidth: 2,
    shadowColor: '#3B82F6',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 10,
    elevation: 8,
  },
  messageBubbleHighlightedOther: {
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
    borderWidth: 2,
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 10,
    elevation: 8,
  },

  /* Quote Block inside message bubble */
  quoteBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    marginBottom: 6,
    alignSelf: 'stretch',
    minWidth: 160,
    overflow: 'hidden',
  },
  quoteBlockMine: {
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
  quoteBlockOther: {
    backgroundColor: '#F1F5F9',
  },
  quoteIndicator: {
    width: 3.5,
    borderRadius: 2,
    alignSelf: 'stretch',
  },
  quoteIndicatorMine: {
    backgroundColor: '#FFFFFF',
  },
  quoteIndicatorOther: {
    backgroundColor: '#102739',
  },
  quoteSender: {
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  quoteSenderMine: {
    color: '#FFFFFF',
  },
  quoteSenderOther: {
    color: '#102739',
  },
  quoteText: {
    fontSize: 13,
    lineHeight: 18,
  },
  quoteTextMine: {
    color: 'rgba(255, 255, 255, 0.9)',
  },
  quoteTextOther: {
    color: '#334155',
  },
  quoteThumb: {
    width: 38,
    height: 38,
    borderRadius: 6,
    marginLeft: 6,
  },

  /* Reply Preview Bar above input */
  replyPreviewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 8,
    position: 'relative',
  },
  replyPreviewIndicator: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
    backgroundColor: '#102739',
  },
  replyPreviewSender: {
    fontSize: 12,
    fontWeight: '700',
    color: '#102739',
  },
  replyPreviewText: {
    fontSize: 13,
    color: '#475569',
    marginTop: 2,
  },
  replyPreviewThumb: {
    width: 36,
    height: 36,
    borderRadius: 6,
    marginRight: 8,
  },
  replyPreviewCloseBtn: {
    padding: 4,
  },

  /* Zalo Action Grid */
  zaloActionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-around',
    paddingVertical: 12,
    gap: 8,
  },
  zaloActionBtn: {
    alignItems: 'center',
    width: '22%',
    paddingVertical: 6,
  },
  zaloActionIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  zaloActionLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
    textAlign: 'center',
  },

  /* Detail Modal */
  detailModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  detailModalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    height: '65%',
    paddingTop: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 20,
  },
  detailModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  detailModalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
  },
  detailSegmentedBar: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginVertical: 10,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    padding: 3,
  },
  detailSegmentTab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
  },
  detailSegmentTabActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  detailSegmentTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  detailSegmentTabTextActive: {
    color: '#2563EB',
    fontWeight: '700',
  },
  detailFilterBar: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
  },
  detailFilterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
  },
  detailFilterPillActive: {
    backgroundColor: '#DBEAFE',
  },
  detailFilterPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  detailFilterPillTextActive: {
    color: '#1D4ED8',
    fontWeight: '700',
  },
  detailUserRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
  },
  detailUserAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  detailUserAvatarText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1E293B',
  },
  detailUserName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1E293B',
  },
  detailUserCode: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },

  // Leader Directory Carousel & Modal Styles
  leadersSection: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingTop: 14,
    paddingBottom: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  leadersHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  leadersSectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  leadersSeeAllText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#2563EB',
  },
  leadersCarousel: {
    paddingHorizontal: 12,
    gap: 10,
  },
  leaderCard: {
    width: 125,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  leaderAvatarContainer: {
    position: 'relative',
    marginBottom: 8,
  },
  leaderAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  leaderAvatarFallback: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#EEF2FF',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#C7D2FE',
  },
  leaderAvatarInitials: {
    fontSize: 16,
    fontWeight: '700',
    color: '#4338CA',
  },
  leaderCrownBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    backgroundColor: '#F59E0B',
    borderRadius: 10,
    width: 18,
    height: 18,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  leaderCardName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
    textAlign: 'center',
    marginBottom: 4,
  },
  leaderDeptBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    marginBottom: 8,
    maxWidth: '100%',
  },
  leaderDeptText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#2563EB',
    textAlign: 'center',
  },
  leaderMsgButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    width: '100%',
    justifyContent: 'center',
  },
  leaderMsgButtonText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#1D4ED8',
  },
  chatSectionTitleRow: {
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  chatSectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  leaderModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  leaderModalContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '85%',
    paddingTop: 16,
  },
  leaderModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  leaderModalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
  },
  leaderModalSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  leaderModalCloseBtn: {
    padding: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 20,
  },
  leaderSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    marginHorizontal: 16,
    marginVertical: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  leaderSearchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    padding: 0,
  },
  leaderListItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  leaderListAvatarContainer: {
    position: 'relative',
  },
  leaderListAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  leaderListAvatarFallback: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#EEF2FF',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  leaderListAvatarInitials: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4338CA',
  },
  leaderCrownBadgeSmall: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    backgroundColor: '#F59E0B',
    borderRadius: 8,
    width: 15,
    height: 15,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#FFFFFF',
  },
  leaderListName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
  },
  leaderListDept: {
    fontSize: 12,
    color: '#2563EB',
    fontWeight: '500',
  },
  leaderListBranch: {
    fontSize: 12,
    color: '#64748B',
  },
  leaderListActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#EFF6FF',
    justifyContent: 'center',
    alignItems: 'center',
  },

  // Create Custom Group Styles (Admin)
  headerCreateGroupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#2563EB',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 3,
  },
  headerCreateGroupBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  createGroupNameContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  createGroupInputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
    marginBottom: 6,
  },
  createGroupNameInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  createGroupNameInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    padding: 0,
  },
  deptFilterScroll: {
    paddingHorizontal: 16,
    gap: 8,
    paddingVertical: 6,
  },
  deptFilterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  deptFilterChipActive: {
    backgroundColor: '#DBEAFE',
    borderColor: '#93C5FD',
  },
  deptFilterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  deptFilterChipTextActive: {
    color: '#1D4ED8',
    fontWeight: '700',
  },
  selectedMembersSection: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#F1F5F9',
    backgroundColor: '#FAFAFA',
  },
  selectedMembersCount: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 4,
  },
  selectedMemberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 16,
    paddingLeft: 4,
    paddingRight: 8,
    paddingVertical: 3,
    gap: 5,
  },
  selectedMemberChipAvatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  selectedMemberChipFallback: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#EEF2FF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  selectedMemberChipFallbackText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#4338CA',
  },
  selectedMemberChipName: {
    fontSize: 12,
    color: '#1E293B',
    maxWidth: 90,
  },
  selectedMemberChipRemove: {
    padding: 2,
  },
  memberSelectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
  },
  memberSelectRowActive: {
    backgroundColor: '#EFF6FF',
  },
  memberSelectCheckbox: {
    marginRight: 10,
  },
  memberSelectAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  memberSelectAvatarFallback: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#EEF2FF',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  memberSelectAvatarInitials: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4338CA',
  },
  memberSelectName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  memberSelectCode: {
    fontSize: 12,
    color: '#64748B',
  },
  memberSelectDept: {
    fontSize: 12,
    color: '#2563EB',
    marginTop: 2,
  },
  createGroupFooter: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  createGroupSubmitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    paddingVertical: 14,
    borderRadius: 14,
    gap: 8,
  },
  createGroupSubmitBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  createGroupSubmitBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
