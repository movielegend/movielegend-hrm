import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import ImageView from 'react-native-image-viewing';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter, useSegments } from 'expo-router';
import {
  searchGroupMessagesApi,
  useAddGroupMembers,
  useCreateCustomChat,
  useGroupMedia,
  useGroupMembers,
  useGroupSettings,
  useLeaveChatGroup,
  usePinnedMessages,
  useRemoveGroupMember,
  useToggleMuteGroup,
  useTogglePinMessage,
  useTransferGroupOwnership,
  useUpdateChatGroup,
  useUpdateGroupMemberRole,
} from '../../hooks/useChat';
import { useAuth } from '../../providers/AuthProvider';
import { useEmployees } from '../../hooks/useEmployees';
import { uploadFile } from '../../api/uploads.api';
import { CustomAlert } from '../../components/CustomAlert';
import { resolveFileUrl } from '../../utils/url';
import { usePresence } from '../presence/usePresence';
import { CHAT_THEME_PRESETS, getChatTheme } from './chat-themes';

interface GroupInfoModalProps {
  visible: boolean;
  onClose: () => void;
  groupId: string;
  groupName: string;
  groupType?: string;
  groupAvatarUrl?: string | null;
  groupThemeKey?: string | null;
  groupBackgroundUrl?: string | null;
  members: Array<{ id: string; userCode?: string; fullName: string; avatarUrl?: string | null }>;
  messages?: any[];
  onOpenCreateGroup?: () => void;
  initialSubView?: SubView;
  onJumpToMessage?: (messageId: string) => void;
}

type SubView =
  | 'MAIN'
  | 'MEMBERS'
  | 'MEDIA'
  | 'SEARCH'
  | 'PINNED'
  | 'ADD_MEMBERS'
  | 'RENAME'
  | 'THEME'
  | 'NOTIFICATIONS'
  | 'CREATE_GROUP'
  | 'TRANSFER_ADMIN';

export function GroupInfoModal({
  visible,
  onClose,
  groupId,
  groupName,
  groupType = 'CUSTOM',
  groupAvatarUrl,
  groupThemeKey,
  groupBackgroundUrl,
  members,
  messages = [],
  onOpenCreateGroup,
  initialSubView = 'MAIN',
  onJumpToMessage,
}: GroupInfoModalProps) {
  const router = useRouter();
  const segments = useSegments();
  const { user } = useAuth();
  const { getStatus } = usePresence();

  const [subView, setSubView] = useState<SubView>(initialSubView);
  const [mediaTab, setMediaTab] = useState<'IMAGE' | 'FILE' | 'LINK'>('IMAGE');
  const [zoomUri, setZoomUri] = useState<string | null>(null);

  const [renameText, setRenameText] = useState(groupName);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingBg, setUploadingBg] = useState(false);
  const [localThemeKey, setLocalThemeKey] = useState<string | null | undefined>(groupThemeKey);
  const [localBgUrl, setLocalBgUrl] = useState<string | null | undefined>(groupBackgroundUrl);

  React.useEffect(() => {
    setLocalThemeKey(groupThemeKey);
    setLocalBgUrl(groupBackgroundUrl);
    if (visible) {
      setSubView(initialSubView);
    }
  }, [groupThemeKey, groupBackgroundUrl, visible, initialSubView]);

  const activeTheme = getChatTheme(localThemeKey);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  const [selectedAddIds, setSelectedAddIds] = useState<string[]>([]);
  const [addSearch, setAddSearch] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [memberRoleFilter, setMemberRoleFilter] = useState<'ALL' | 'ADMIN' | 'MEMBER'>('ALL');
  const [managingMember, setManagingMember] = useState<{
    id: string;
    fullName: string;
    role: 'ADMIN' | 'MEMBER';
    isCreator?: boolean;
  } | null>(null);

  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMemberIds, setNewGroupMemberIds] = useState<string[]>([]);
  const [newGroupSearch, setNewGroupSearch] = useState('');

  const [notifMode, setNotifMode] = useState<'ALL' | 'MENTIONS' | 'NONE'>('ALL');
  const [muteCalls, setMuteCalls] = useState(false);
  const [notifSound, setNotifSound] = useState('Pop Ding');

  const settingsQuery = useGroupSettings(groupId, visible);
  const groupMembersQuery = useGroupMembers(groupId, visible);
  const mediaQuery = useGroupMedia(groupId, undefined, visible && subView === 'MEDIA');
  const pinnedQuery = usePinnedMessages(groupId, visible && subView === 'PINNED');
  const employeesQuery = useEmployees({ limit: 200 });

  const updateGroupMutation = useUpdateChatGroup(groupId);
  const addMembersMutation = useAddGroupMembers(groupId);
  const removeMemberMutation = useRemoveGroupMember(groupId);
  const updateMemberRoleMutation = useUpdateGroupMemberRole(groupId);
  const transferOwnershipMutation = useTransferGroupOwnership(groupId);
  const leaveGroupMutation = useLeaveChatGroup(groupId);
  const toggleMuteMutation = useToggleMuteGroup(groupId);
  const togglePinMutation = useTogglePinMessage(groupId);
  const createCustomChatMutation = useCreateCustomChat();

  const resolvedMembers = useMemo<
    Array<{
      id: string;
      userCode?: string;
      fullName: string;
      avatarUrl?: string | null;
      role: 'ADMIN' | 'MEMBER';
      isCreator: boolean;
    }>
  >(() => {
    const apiList = Array.isArray(groupMembersQuery.data) ? groupMembersQuery.data : [];
    if (apiList.length > 0) {
      return apiList.map((m: any) => ({
        id: m.id || m.userId,
        userCode: m.userCode || '',
        fullName: m.fullName || 'Thành viên',
        avatarUrl: m.avatarUrl ?? null,
        role: (m.role === 'ADMIN' ? 'ADMIN' : 'MEMBER') as 'ADMIN' | 'MEMBER',
        isCreator: Boolean(m.isCreator),
      }));
    }
    return members.map((m) => ({
      ...m,
      role: 'MEMBER' as 'ADMIN' | 'MEMBER',
      isCreator: false,
    }));
  }, [groupMembersQuery.data, members]);

  const isCurrentUserGroupAdmin = useMemo(() => {
    if (groupType !== 'CUSTOM' || !user?.id) return false;
    const me = resolvedMembers.find((m) => m.id === user.id);
    return Boolean(me && (me.role === 'ADMIN' || me.isCreator));
  }, [groupType, resolvedMembers, user?.id]);

  const isCurrentUserCreator = useMemo(() => {
    if (groupType !== 'CUSTOM' || !user?.id) return false;
    const me = resolvedMembers.find((m) => m.id === user.id);
    if (me?.isCreator) return true;
    const hasExplicitCreator = resolvedMembers.some((m) => m.isCreator);
    return !hasExplicitCreator && Boolean(me && me.role === 'ADMIN');
  }, [groupType, resolvedMembers, user?.id]);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return resolvedMembers.filter((m) => {
      if (memberRoleFilter === 'ADMIN' && m.role !== 'ADMIN' && !m.isCreator) return false;
      if (memberRoleFilter === 'MEMBER' && (m.role === 'ADMIN' || m.isCreator)) return false;
      if (!q) return true;
      return (
        m.fullName.toLowerCase().includes(q) ||
        (m.userCode || '').toLowerCase().includes(q)
      );
    });
  }, [resolvedMembers, memberSearch, memberRoleFilter]);

  const isDirect = groupType === 'DIRECT';
  const isMuted = Boolean(settingsQuery.data?.isMuted);
  const pinnedCount = settingsQuery.data?.pinnedCount ?? 0;
  const hasOnlineMember = useMemo(
    () => members.some((m) => getStatus(m.id).isOnline),
    [members, getStatus],
  );

  const isImageAttachment = (m: any) => {
    const ft = String(m?.fileType || '').toUpperCase();
    const url = String(m?.fileUrl || '').toLowerCase();
    return (
      ft === 'IMAGE' ||
      ft === 'IMAGE_ALBUM' ||
      ft.startsWith('IMAGE/') ||
      /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(url)
    );
  };

  const allMediaItems = useMemo(() => {
    const apiItems = mediaQuery.data?.items;
    const rawSource =
      Array.isArray(apiItems) && apiItems.length > 0
        ? apiItems
        : [...messages].reverse().filter(
            (m: any) =>
              Boolean(m?.fileUrl) || Boolean(m?.content && /https?:\/\/\S+/i.test(m.content)),
          );

    const expanded: any[] = [];
    for (const m of rawSource) {
      if (m?.fileType === 'IMAGE_ALBUM' && typeof m?.fileUrl === 'string') {
        try {
          const parsed = JSON.parse(m.fileUrl);
          if (Array.isArray(parsed)) {
            parsed.forEach((url: string, idx: number) => {
              if (url) {
                expanded.push({
                  ...m,
                  id: `${m.id}__${idx}`,
                  fileType: 'IMAGE',
                  fileUrl: url,
                });
              }
            });
            continue;
          }
        } catch {
          // Fall through if fileUrl is already a single URL
        }
      }
      expanded.push(m);
    }
    return expanded;
  }, [mediaQuery.data?.items, messages]);

  const imageItems = useMemo(
    () => allMediaItems.filter((m: any) => m.fileUrl && isImageAttachment(m)),
    [allMediaItems],
  );
  const fileItems = useMemo(
    () => allMediaItems.filter((m: any) => m.fileUrl && !isImageAttachment(m)),
    [allMediaItems],
  );
  const linkItems = useMemo(
    () =>
      allMediaItems.filter((m: any) => {
        const content = String(m?.content || '');
        const isSticker =
          content.startsWith('GIPHY_STICKER:') ||
          content.startsWith('LOTTIE_STICKER:') ||
          content.startsWith('STATIC_STICKER:');
        return !isSticker && /https?:\/\/\S+/i.test(content);
      }),
    [allMediaItems],
  );

  const allEmployees = useMemo(() => {
    return Array.isArray(employeesQuery.data)
      ? employeesQuery.data
      : employeesQuery.data?.items ?? [];
  }, [employeesQuery.data]);

  const candidateToAdd = useMemo(() => {
    const existingIds = new Set(members.map((m) => m.id));
    const q = addSearch.trim().toLowerCase();
    return allEmployees
      .filter((e: any) => e?.id && !existingIds.has(e.id))
      .filter((e: any) => {
        if (!q) return true;
        const name = (e.profile?.fullName || e.fullName || e.userCode || '').toLowerCase();
        return name.includes(q);
      });
  }, [addSearch, allEmployees, members]);

  const candidateForNewGroup = useMemo(() => {
    const q = newGroupSearch.trim().toLowerCase();
    return allEmployees.filter((e: any) => {
      if (!e?.id) return false;
      if (!q) return true;
      const name = (e.profile?.fullName || e.fullName || e.userCode || '').toLowerCase();
      return name.includes(q);
    });
  }, [allEmployees, newGroupSearch]);

  const handleCloseModal = () => {
    setSubView('MAIN');
    onClose();
  };

  const handlePickGroupAvatar = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        CustomAlert.alert('Thiếu quyền', 'Vui lòng cấp quyền thư viện ảnh để đổi ảnh nhóm.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.85,
      });
      if (res.canceled || !res.assets?.[0]?.uri) return;
      setUploadingAvatar(true);
      const uploaded = await uploadFile({
        uri: res.assets[0].uri,
        name: `group-avatar-${Date.now()}.jpg`,
        mimeType: 'image/jpeg',
        purpose: 'EMPLOYEE_DOCUMENT',
      });
      await updateGroupMutation.mutateAsync({ avatarUrl: uploaded.fileUrl });
      CustomAlert.alert('Thành công', 'Đã cập nhật ảnh đại diện nhóm.');
    } catch (err: any) {
      CustomAlert.alert('Lỗi', err?.response?.data?.message || 'Không thể cập nhật ảnh nhóm');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handlePickBackgroundImage = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        CustomAlert.alert('Thiếu quyền', 'Vui lòng cấp quyền thư viện ảnh để chọn hình nền.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.85,
      });
      if (res.canceled || !res.assets?.[0]?.uri) return;
      setUploadingBg(true);
      const uploaded = await uploadFile({
        uri: res.assets[0].uri,
        name: `chat-bg-${Date.now()}.jpg`,
        mimeType: 'image/jpeg',
        purpose: 'EMPLOYEE_DOCUMENT',
      });
      await updateGroupMutation.mutateAsync({ backgroundUrl: uploaded.fileUrl });
      setLocalBgUrl(uploaded.fileUrl);
      CustomAlert.alert('Thành công', 'Đã cập nhật hình nền đoạn chat.');
    } catch (err: any) {
      CustomAlert.alert('Lỗi', err?.response?.data?.message || 'Không thể cập nhật hình nền');
    } finally {
      setUploadingBg(false);
    }
  };

  const handleSelectThemePreset = async (themeKey: string) => {
    try {
      setLocalThemeKey(themeKey);
      setLocalBgUrl(null);
      await updateGroupMutation.mutateAsync({ themeKey, backgroundUrl: null });
    } catch (err: any) {
      CustomAlert.alert('Lỗi', err?.response?.data?.message || 'Không thể đổi chủ đề đoạn chat');
    }
  };

  const handleClearBackground = async () => {
    try {
      setLocalBgUrl(null);
      await updateGroupMutation.mutateAsync({ backgroundUrl: null });
    } catch (err: any) {
      CustomAlert.alert('Lỗi', err?.response?.data?.message || 'Không thể xóa hình nền');
    }
  };

  const handleSaveRename = async () => {
    const trimmed = renameText.trim();
    if (!trimmed) {
      CustomAlert.alert('Thông báo', 'Vui lòng nhập tên nhóm.');
      return;
    }
    try {
      await updateGroupMutation.mutateAsync({ name: trimmed });
      setSubView('MAIN');
    } catch (err: any) {
      CustomAlert.alert('Lỗi', err?.response?.data?.message || 'Không thể đổi tên nhóm');
    }
  };

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await searchGroupMessagesApi(groupId, q);
      setSearchResults(res.items ?? []);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleAddSelectedMembers = async () => {
    if (selectedAddIds.length === 0) return;
    try {
      await addMembersMutation.mutateAsync(selectedAddIds);
      setSelectedAddIds([]);
      setAddSearch('');
      setSubView('MAIN');
      CustomAlert.alert('Thành công', 'Đã thêm thành viên vào nhóm.');
    } catch (err: any) {
      CustomAlert.alert('Lỗi', err?.response?.data?.message || 'Không thể thêm thành viên');
    }
  };

  const handleCreateNewGroup = async () => {
    if (newGroupMemberIds.length === 0) {
      CustomAlert.alert('Thông báo', 'Vui lòng chọn ít nhất 1 thành viên.');
      return;
    }
    const selectedNames = allEmployees
      .filter((e: any) => newGroupMemberIds.includes(e.id))
      .map((e: any) => {
        const full = e.profile?.fullName || e.fullName || e.userCode || 'Thành viên';
        return full.split(' ').slice(-1)[0] || full;
      });
    const autoName =
      selectedNames.slice(0, 3).join(', ') + (selectedNames.length > 3 ? '...' : '');
    const trimmed = newGroupName.trim() || autoName || 'Nhóm mới';
    try {
      const created: any = await createCustomChatMutation.mutateAsync({
        name: trimmed,
        memberIds: newGroupMemberIds,
      });
      const createdId = created?.id || created?.data?.id;
      setNewGroupName('');
      setNewGroupMemberIds([]);
      setNewGroupSearch('');
      handleCloseModal();
      if (createdId) {
        const rootSegment = segments[0];
        const basePath =
          rootSegment === 'admin'
            ? '/admin/chat'
            : rootSegment === 'leader'
            ? '/leader/chat'
            : '/employee/chat';
        router.push(`${basePath}/${createdId}?name=${encodeURIComponent(trimmed)}` as any);
      }
    } catch (err: any) {
      CustomAlert.alert('Lỗi', err?.response?.data?.message || 'Không thể tạo nhóm chat mới');
    }
  };

  const handleLeaveGroup = () => {
    const otherMembers = resolvedMembers.filter((m) => m.id !== user?.id);
    const adminCount = resolvedMembers.filter((m) => m.role === 'ADMIN' || m.isCreator).length;

    if (groupType === 'CUSTOM' && isCurrentUserGroupAdmin && adminCount <= 1 && otherMembers.length > 0) {
      setSubView('TRANSFER_ADMIN');
      return;
    }

    CustomAlert.alert('Rời khỏi đoạn chat', `Bạn có chắc muốn rời khỏi nhóm "${groupName}"?`, [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Rời nhóm',
        style: 'destructive',
        onPress: async () => {
          try {
            await leaveGroupMutation.mutateAsync(undefined);
            handleCloseModal();
            router.back();
          } catch (err: any) {
            CustomAlert.alert('Lỗi', err?.response?.data?.message || 'Không thể rời nhóm');
          }
        },
      },
    ]);
  };

  const handleOpenMemberActions = (member: {
    id: string;
    fullName: string;
    role: 'ADMIN' | 'MEMBER';
    isCreator?: boolean;
  }) => {
    if (groupType !== 'CUSTOM' || !isCurrentUserGroupAdmin || member.id === user?.id) return;
    setManagingMember(member);
  };

  const handleOpenCreateGroupFlow = () => {
    if (onOpenCreateGroup) {
      handleCloseModal();
      onOpenCreateGroup();
      return;
    }
    setNewGroupName('');
    setNewGroupMemberIds([]);
    setNewGroupSearch('');
    setSubView('CREATE_GROUP');
  };

  const renderInitials = (name: string) =>
    name
      .split(' ')
      .filter(Boolean)
      .slice(-2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('');

  const resolvedGroupAvatar = groupAvatarUrl ? resolveFileUrl(groupAvatarUrl) : null;

  const subViewTitle =
    subView === 'MEMBERS'
      ? `Thành viên (${members.length})`
      : subView === 'MEDIA'
      ? 'File phương tiện, liên kết và file'
      : subView === 'SEARCH'
      ? 'Tìm kiếm trong đoạn chat'
      : subView === 'PINNED'
      ? 'Tin nhắn đã ghim'
      : subView === 'ADD_MEMBERS'
      ? 'Thêm thành viên'
      : subView === 'RENAME'
      ? 'Đổi tên hoặc ảnh nhóm'
      : subView === 'THEME'
      ? 'Chủ đề & Hình nền'
      : subView === 'NOTIFICATIONS'
      ? 'Thông báo và âm thanh'
      : subView === 'CREATE_GROUP'
      ? 'Tạo nhóm chat mới'
      : subView === 'TRANSFER_ADMIN'
      ? 'Chuyển quyền quản trị viên'
      : '';

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleCloseModal}>
      <StatusBar style="dark" />
      <SafeAreaView
        style={[
          styles.container,
          (subView === 'CREATE_GROUP' || subView === 'ADD_MEMBERS') && { backgroundColor: '#FFFFFF' },
        ]}
        edges={['top', 'bottom']}
      >
        {/* Header Bar: Minimalist chevron-only on MAIN, Cancel/Title/Create on CREATE_GROUP, titled bar on other SubViews */}
        {subView === 'MAIN' ? (
          <View style={styles.mainTopBar}>
            <Pressable onPress={handleCloseModal} hitSlop={12} style={styles.backBtn}>
              <MaterialCommunityIcons name="chevron-left" size={30} color="#0F172A" />
            </Pressable>
          </View>
        ) : subView === 'CREATE_GROUP' ? (
          <View style={styles.subTopBar}>
            <Pressable onPress={() => setSubView('MAIN')} hitSlop={10}>
              <Text style={styles.headerTextBtn}>Hủy</Text>
            </Pressable>
            <Text style={styles.topBarTitle}>Nhóm mới</Text>
            <Pressable
              disabled={newGroupMemberIds.length === 0 || createCustomChatMutation.isPending}
              onPress={() => void handleCreateNewGroup()}
              hitSlop={10}
            >
              {createCustomChatMutation.isPending ? (
                <ActivityIndicator size="small" color="#0084FF" />
              ) : (
                <Text
                  style={[
                    styles.headerTextBtn,
                    { fontWeight: '700' },
                    newGroupMemberIds.length === 0 && { opacity: 0.38 },
                  ]}
                >
                  Tạo
                </Text>
              )}
            </Pressable>
          </View>
        ) : subView === 'ADD_MEMBERS' ? (
          <View style={styles.subTopBar}>
            <Pressable
              onPress={() => {
                setSelectedAddIds([]);
                setAddSearch('');
                setSubView('MAIN');
              }}
              hitSlop={10}
            >
              <Text style={styles.headerTextBtn}>Hủy</Text>
            </Pressable>
            <Text style={styles.topBarTitle}>Thêm thành viên</Text>
            <Pressable
              disabled={selectedAddIds.length === 0 || addMembersMutation.isPending}
              onPress={() => void handleAddSelectedMembers()}
              hitSlop={10}
            >
              {addMembersMutation.isPending ? (
                <ActivityIndicator size="small" color="#0084FF" />
              ) : (
                <Text
                  style={[
                    styles.headerTextBtn,
                    { fontWeight: '700' },
                    selectedAddIds.length === 0 && { opacity: 0.38 },
                  ]}
                >
                  Thêm{selectedAddIds.length > 0 ? ` (${selectedAddIds.length})` : ''}
                </Text>
              )}
            </Pressable>
          </View>
        ) : (
          <View style={styles.subTopBar}>
            <Pressable
              onPress={() =>
                initialSubView === 'PINNED' && subView === 'PINNED'
                  ? handleCloseModal()
                  : setSubView('MAIN')
              }
              hitSlop={10}
              style={styles.backBtn}
            >
              <MaterialCommunityIcons name="chevron-left" size={28} color="#0F172A" />
            </Pressable>
            <Text style={styles.topBarTitle} numberOfLines={1}>
              {subViewTitle}
            </Text>
            <View style={{ width: 36 }} />
          </View>
        )}

        {subView === 'MAIN' && (
          <ScrollView contentContainerStyle={styles.scrollBody} showsVerticalScrollIndicator={false}>
            {/* Hero Avatar & Group Title */}
            <View style={styles.heroSection}>
              <View style={styles.heroAvatarWrapper}>
                <View style={styles.heroAvatarRing}>
                  {resolvedGroupAvatar ? (
                    <Image source={{ uri: resolvedGroupAvatar }} style={styles.heroAvatarImage} />
                  ) : isDirect ? (
                    <View style={[styles.heroAvatarFallback, { backgroundColor: '#DBEAFE' }]}>
                      <Text style={{ fontSize: 30, fontWeight: '700', color: '#102739' }}>
                        {renderInitials(groupName)}
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.heroAvatarFallback}>
                      <MaterialCommunityIcons name="account-group" size={42} color="#102739" />
                    </View>
                  )}
                </View>
                {hasOnlineMember && <View style={styles.heroOnlineDot} />}
              </View>

              <Text style={styles.heroTitle}>{groupName}</Text>

              {!isDirect && (
                <Pressable
                  onPress={() => {
                    setRenameText(groupName);
                    setSubView('RENAME');
                  }}
                >
                  <Text style={styles.heroEditLink}>Đổi tên hoặc ảnh</Text>
                </Pressable>
              )}

              {/* Quick Action Circles (Messenger Style) */}
              <View style={styles.quickActionsRow}>
                {!isDirect && (
                  <Pressable
                    style={styles.quickActionItem}
                    onPress={() => setSubView('ADD_MEMBERS')}
                  >
                    <View style={styles.quickActionCircle}>
                      <MaterialCommunityIcons name="account-plus" size={22} color="#0F172A" />
                    </View>
                    <Text style={styles.quickActionLabel}>Thêm</Text>
                  </Pressable>
                )}

                <Pressable
                  style={styles.quickActionItem}
                  onPress={() => toggleMuteMutation.mutate(undefined)}
                >
                  <View
                    style={[styles.quickActionCircle, isMuted && styles.quickActionCircleActive]}
                  >
                    <MaterialCommunityIcons
                      name={isMuted ? 'bell-off' : 'bell'}
                      size={21}
                      color={isMuted ? '#DC2626' : '#0F172A'}
                    />
                  </View>
                  <Text style={styles.quickActionLabel}>{isMuted ? 'Đã tắt' : 'Thông báo'}</Text>
                </Pressable>

                <Pressable style={styles.quickActionItem} onPress={() => setSubView('SEARCH')}>
                  <View style={styles.quickActionCircle}>
                    <MaterialCommunityIcons name="magnify" size={22} color="#0F172A" />
                  </View>
                  <Text style={styles.quickActionLabel}>Tìm kiếm</Text>
                </Pressable>

                {!isDirect ? (
                  <Pressable
                    style={styles.quickActionItem}
                    onPress={() => setSubView('THEME')}
                  >
                    <View style={styles.quickActionCircle}>
                      <MaterialCommunityIcons name="palette" size={21} color={activeTheme.accentColor} />
                    </View>
                    <Text style={styles.quickActionLabel}>Chủ đề</Text>
                  </Pressable>
                ) : (
                  <Pressable style={styles.quickActionItem} onPress={() => setSubView('THEME')}>
                    <View style={styles.quickActionCircle}>
                      <MaterialCommunityIcons name="palette" size={21} color={activeTheme.accentColor} />
                    </View>
                    <Text style={styles.quickActionLabel}>Chủ đề</Text>
                  </Pressable>
                )}
              </View>
            </View>

            {/* Members Section */}
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>{members.length} thành viên</Text>
                <Pressable onPress={() => setSubView('MEMBERS')}>
                  <Text style={styles.sectionActionLink}>Xem tất cả</Text>
                </Pressable>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.membersStrip}
              >
                {members.slice(0, 15).map((m) => {
                  const uri = m.avatarUrl ? resolveFileUrl(m.avatarUrl) : null;
                  const isOnline = getStatus(m.id).isOnline;
                  const shortName = m.fullName.split(' ').slice(-1)[0] || m.fullName;
                  return (
                    <Pressable
                      key={m.id}
                      style={styles.memberAvatarTile}
                      onPress={() => setSubView('MEMBERS')}
                    >
                      <View style={styles.memberAvatarBox}>
                        {uri ? (
                          <Image source={{ uri }} style={styles.memberAvatarImg} />
                        ) : (
                          <View style={styles.memberAvatarFallback}>
                            <Text style={styles.memberAvatarInitials}>
                              {renderInitials(m.fullName)}
                            </Text>
                          </View>
                        )}
                        {isOnline && <View style={styles.onlineDot} />}
                      </View>
                      <Text style={styles.memberShortName} numberOfLines={1}>
                        {shortName}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Chat Info Section (Clean single card like Messenger) */}
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionLabel}>Thông tin về đoạn chat</Text>
              <View style={styles.groupCard}>
                <Pressable
                  style={styles.actionRow}
                  onPress={() => setSubView('THEME')}
                >
                  <View style={styles.rowIconWrap}>
                    <View
                      style={[
                        styles.themeDotMini,
                        { backgroundColor: activeTheme.previewColor },
                      ]}
                    />
                  </View>
                  <Text style={styles.actionRowText}>Chủ đề</Text>
                  <Text style={styles.actionRowValue}>
                    {localBgUrl ? 'Ảnh nền riêng' : activeTheme.label}
                  </Text>
                  <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
                </Pressable>
                <Pressable
                  style={[styles.actionRow, styles.actionRowLast]}
                  onPress={() => {
                    setMediaTab('IMAGE');
                    setSubView('MEDIA');
                  }}
                >
                  <View style={styles.rowIconWrap}>
                    <MaterialCommunityIcons
                      name="image-multiple-outline"
                      size={21}
                      color="#0F172A"
                    />
                  </View>
                  <Text style={styles.actionRowText}>File phương tiện, liên kết và file</Text>
                  <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
                </Pressable>
              </View>
            </View>

            {/* Actions Section */}
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionLabel}>Hành động</Text>
              <View style={styles.groupCard}>
                <Pressable
                  style={styles.actionRow}
                  onPress={() => toggleMuteMutation.mutate(undefined)}
                >
                  <View style={styles.rowIconWrap}>
                    <MaterialCommunityIcons
                      name={isMuted ? 'bell-off' : 'bell'}
                      size={20}
                      color={isMuted ? '#DC2626' : '#0F172A'}
                    />
                  </View>
                  <Text style={styles.actionRowText}>
                    {isMuted ? 'Bật thông báo về đoạn chat' : 'Tắt thông báo về đoạn chat'}
                  </Text>
                  <Text style={[styles.actionRowValue, isMuted && { color: '#DC2626' }]}>
                    {isMuted ? 'Đang tắt' : 'Đang bật'}
                  </Text>
                </Pressable>

                <Pressable
                  style={styles.actionRow}
                  onPress={() => setSubView('NOTIFICATIONS')}
                >
                  <View style={styles.rowIconWrap}>
                    <MaterialCommunityIcons name="volume-high" size={21} color="#0F172A" />
                  </View>
                  <Text style={styles.actionRowText}>Thông báo và âm thanh</Text>
                  <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
                </Pressable>

                <Pressable style={styles.actionRow} onPress={handleOpenCreateGroupFlow}>
                  <View style={styles.rowIconWrap}>
                    <MaterialCommunityIcons name="account-multiple" size={21} color="#0F172A" />
                  </View>
                  <Text style={styles.actionRowText}>Tạo nhóm chat mới</Text>
                  <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
                </Pressable>

                <Pressable
                  style={[styles.actionRow, styles.actionRowLast]}
                  onPress={() => setSubView('PINNED')}
                >
                  <View style={styles.rowIconWrap}>
                    <MaterialCommunityIcons name="pin" size={20} color="#0F172A" />
                  </View>
                  <Text style={styles.actionRowText}>Tin nhắn đã ghim</Text>
                  <Text style={styles.actionRowValue}>{pinnedCount}</Text>
                  <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
                </Pressable>
              </View>
            </View>

            {/* Privacy & Support Section */}
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionLabel}>Quyền riêng tư và hỗ trợ</Text>
              <View style={styles.groupCard}>
                {groupType === 'CUSTOM' ? (
                  <Pressable
                    style={[styles.actionRow, styles.actionRowLast]}
                    onPress={handleLeaveGroup}
                  >
                    <View style={styles.rowIconWrap}>
                      <MaterialCommunityIcons name="exit-to-app" size={21} color="#DC2626" />
                    </View>
                    <Text style={[styles.actionRowText, { color: '#DC2626' }]}>
                      Rời khỏi đoạn chat
                    </Text>
                  </Pressable>
                ) : (
                  <View style={[styles.actionRow, styles.actionRowLast]}>
                    <View style={styles.rowIconWrap}>
                      <MaterialCommunityIcons name="shield-check-outline" size={21} color="#64748B" />
                    </View>
                    <Text style={[styles.actionRowText, { color: '#64748B', fontWeight: '500' }]}>
                      {isDirect
                        ? 'Cuộc trò chuyện trực tiếp nội bộ'
                        : 'Nhóm mặc định theo cơ cấu công ty'}
                    </Text>
                  </View>
                )}
              </View>
            </View>
          </ScrollView>
        )}

        {/* SubView: Full Members List with Search & Role Filter */}
        {subView === 'MEMBERS' && (
          <View style={{ flex: 1 }}>
            <View style={styles.searchBarRow}>
              <TextInput
                style={styles.searchInput}
                value={memberSearch}
                onChangeText={setMemberSearch}
                placeholder="Tìm kiếm / lọc thành viên..."
                placeholderTextColor="#94A3B8"
              />
            </View>
            {groupType === 'CUSTOM' && (
              <View style={styles.tabRow}>
                {(
                  [
                    { key: 'ALL', label: `Tất cả (${resolvedMembers.length})` },
                    {
                      key: 'ADMIN',
                      label: `Quản trị (${resolvedMembers.filter((m) => m.role === 'ADMIN' || m.isCreator).length})`,
                    },
                    {
                      key: 'MEMBER',
                      label: `Thành viên (${resolvedMembers.filter((m) => m.role !== 'ADMIN' && !m.isCreator).length})`,
                    },
                  ] as const
                ).map((f) => (
                  <Pressable
                    key={f.key}
                    style={[styles.tabPill, memberRoleFilter === f.key && styles.tabPillActive]}
                    onPress={() => setMemberRoleFilter(f.key)}
                  >
                    <Text
                      style={[
                        styles.tabPillText,
                        memberRoleFilter === f.key && styles.tabPillTextActive,
                      ]}
                    >
                      {f.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            <FlatList
              data={filteredMembers}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.listPad}
              ListEmptyComponent={
                <Text style={styles.emptyHint}>Không tìm thấy thành viên phù hợp.</Text>
              }
              renderItem={({ item }) => {
                const uri = item.avatarUrl ? resolveFileUrl(item.avatarUrl) : null;
                const isOnline = getStatus(item.id).isOnline;
                const canManage =
                  groupType === 'CUSTOM' &&
                  isCurrentUserGroupAdmin &&
                  item.id !== user?.id &&
                  !item.isCreator &&
                  (item.role !== 'ADMIN' || isCurrentUserCreator);
                return (
                  <Pressable
                    style={styles.listRow}
                    disabled={!canManage}
                    onPress={() => handleOpenMemberActions(item)}
                  >
                    <View style={styles.listAvatarBox}>
                      {uri ? (
                        <Image source={{ uri }} style={styles.listAvatarImg} />
                      ) : (
                        <View style={styles.listAvatarFallback}>
                          <Text style={styles.memberAvatarInitials}>
                            {renderInitials(item.fullName)}
                          </Text>
                        </View>
                      )}
                      {isOnline && <View style={styles.onlineDotSmall} />}
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Text style={styles.listRowTitle}>{item.fullName}</Text>
                        {groupType === 'CUSTOM' && item.isCreator ? (
                          <View style={[styles.groupAdminBadge, { backgroundColor: '#FEF3C7' }]}>
                            <Text style={[styles.groupAdminBadgeText, { color: '#B45309' }]}>
                              Trưởng nhóm
                            </Text>
                          </View>
                        ) : groupType === 'CUSTOM' && item.role === 'ADMIN' ? (
                          <View style={styles.groupAdminBadge}>
                            <Text style={styles.groupAdminBadgeText}>Quản trị viên</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.listRowSub}>
                        {isOnline ? 'Đang hoạt động' : item.userCode || 'Thành viên'}
                      </Text>
                    </View>
                    {canManage && (
                      <MaterialCommunityIcons name="dots-vertical" size={20} color="#64748B" />
                    )}
                  </Pressable>
                );
              }}
            />
          </View>
        )}

        {/* SubView: Transfer Group Admin before leaving */}
        {subView === 'TRANSFER_ADMIN' && (
          <View style={{ flex: 1 }}>
            <Text style={styles.transferAdminHint}>
              Bạn là quản trị viên duy nhất của nhóm. Hãy chọn 1 thành viên để chuyển quyền quản trị viên trước khi rời nhóm:
            </Text>
            <FlatList
              data={resolvedMembers.filter((m) => m.id !== user?.id)}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.listPad}
              renderItem={({ item }) => {
                const uri = item.avatarUrl ? resolveFileUrl(item.avatarUrl) : null;
                return (
                  <Pressable
                    style={styles.listRow}
                    onPress={() => {
                      CustomAlert.alert(
                        'Chuyển quyền & rời nhóm',
                        `Chỉ định "${item.fullName}" làm quản trị viên mới và rời khỏi nhóm "${groupName}"?`,
                        [
                          { text: 'Hủy', style: 'cancel' },
                          {
                            text: 'Xác nhận',
                            style: 'destructive',
                            onPress: async () => {
                              try {
                                await leaveGroupMutation.mutateAsync(item.id);
                                handleCloseModal();
                                router.back();
                              } catch (err: any) {
                                CustomAlert.alert(
                                  'Lỗi',
                                  err?.response?.data?.message || 'Không thể rời nhóm',
                                );
                              }
                            },
                          },
                        ],
                      );
                    }}
                  >
                    <View style={styles.listAvatarBox}>
                      {uri ? (
                        <Image source={{ uri }} style={styles.listAvatarImg} />
                      ) : (
                        <View style={styles.listAvatarFallback}>
                          <Text style={styles.memberAvatarInitials}>
                            {renderInitials(item.fullName)}
                          </Text>
                        </View>
                      )}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.listRowTitle}>{item.fullName}</Text>
                      <Text style={styles.listRowSub}>{item.userCode || 'Thành viên'}</Text>
                    </View>
                    <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
                  </Pressable>
                );
              }}
            />
          </View>
        )}

        {/* SubView: Media / Files / Links */}
        {subView === 'MEDIA' && (
          <View style={{ flex: 1 }}>
            <View style={styles.tabRow}>
              {(['IMAGE', 'FILE', 'LINK'] as const).map((t) => (
                <Pressable
                  key={t}
                  style={[styles.tabPill, mediaTab === t && styles.tabPillActive]}
                  onPress={() => setMediaTab(t)}
                >
                  <Text style={[styles.tabPillText, mediaTab === t && styles.tabPillTextActive]}>
                    {t === 'IMAGE'
                      ? `Ảnh (${imageItems.length})`
                      : t === 'FILE'
                      ? `File (${fileItems.length})`
                      : `Liên kết (${linkItems.length})`}
                  </Text>
                </Pressable>
              ))}
            </View>

            {mediaTab === 'IMAGE' ? (
              <FlatList
                key="media-images-grid"
                data={imageItems}
                numColumns={3}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.listPad}
                ListEmptyComponent={<Text style={styles.emptyHint}>Không có ảnh nào.</Text>}
                renderItem={({ item }) => {
                  const uri = resolveFileUrl(item.fileUrl);
                  return (
                    <Pressable
                      style={[styles.mediaGridCell, { margin: 2 }]}
                      onPress={() => uri && setZoomUri(uri)}
                    >
                      {uri ? <Image source={{ uri }} style={styles.mediaGridImg} /> : null}
                    </Pressable>
                  );
                }}
              />
            ) : mediaTab === 'FILE' ? (
              <FlatList
                key="media-files-list"
                data={fileItems}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.listPad}
                ListEmptyComponent={<Text style={styles.emptyHint}>Không có file nào.</Text>}
                renderItem={({ item }) => (
                  <Pressable
                    style={styles.listRow}
                    onPress={() => {
                      const url = resolveFileUrl(item.fileUrl);
                      if (url) void Linking.openURL(url);
                    }}
                  >
                    <MaterialCommunityIcons name="file-document-outline" size={24} color="#102739" />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.listRowTitle} numberOfLines={1}>
                        {item.fileName || 'Tệp đính kèm'}
                      </Text>
                      <Text style={styles.listRowSub}>
                        {new Date(item.createdAt).toLocaleDateString('vi-VN')}
                      </Text>
                    </View>
                  </Pressable>
                )}
              />
            ) : (
              <FlatList
                key="media-links-list"
                data={linkItems}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.listPad}
                ListEmptyComponent={<Text style={styles.emptyHint}>Không có liên kết nào.</Text>}
                renderItem={({ item }) => {
                  const match = item.content?.match(/https?:\/\/\S+/i);
                  const url = match?.[0];
                  return (
                    <Pressable
                      style={styles.listRow}
                      onPress={() => url && void Linking.openURL(url)}
                    >
                      <MaterialCommunityIcons name="link-variant" size={22} color="#2563EB" />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.listRowTitle, { color: '#2563EB' }]} numberOfLines={2}>
                          {url || item.content}
                        </Text>
                        <Text style={styles.listRowSub}>
                          {new Date(item.createdAt).toLocaleDateString('vi-VN')}
                        </Text>
                      </View>
                    </Pressable>
                  );
                }}
              />
            )}
          </View>
        )}

        {/* SubView: Search Messages */}
        {subView === 'SEARCH' && (
          <View style={{ flex: 1 }}>
            <View style={styles.searchBarRow}>
              <TextInput
                style={styles.searchInput}
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Nhập nội dung cần tìm..."
                placeholderTextColor="#94A3B8"
                onSubmitEditing={() => void handleSearch()}
                returnKeyType="search"
              />
              <Pressable style={styles.searchBtn} onPress={() => void handleSearch()}>
                <Text style={styles.searchBtnText}>Tìm</Text>
              </Pressable>
            </View>
            {searching ? (
              <ActivityIndicator style={{ marginTop: 24 }} color="#102739" />
            ) : (
              <FlatList
                data={searchResults}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.listPad}
                ListEmptyComponent={
                  <Text style={styles.emptyHint}>
                    {searchQuery ? 'Không tìm thấy tin nhắn phù hợp.' : 'Nhập từ khóa để tìm kiếm.'}
                  </Text>
                }
                renderItem={({ item }) => (
                  <View style={styles.listRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.listRowTitle}>
                        {item.sender?.profile?.fullName || item.sender?.userCode || 'Thành viên'}
                      </Text>
                      <Text style={styles.listRowSub}>{item.content}</Text>
                    </View>
                  </View>
                )}
              />
            )}
          </View>
        )}

        {/* SubView: Pinned Messages (Messenger Bubble Style) */}
        {subView === 'PINNED' && (
          <FlatList
            data={pinnedQuery.data?.items ?? []}
            keyExtractor={(item: any) => item.id}
            contentContainerStyle={styles.pinnedListPad}
            ListEmptyComponent={<Text style={styles.emptyHint}>Chưa có tin nhắn nào được ghim.</Text>}
            renderItem={({ item }: any) => {
              const senderName =
                item.sender?.profile?.fullName || item.sender?.userCode || 'Thành viên';
              const senderAvatar = item.sender?.profile?.avatarUrl
                ? resolveFileUrl(item.sender.profile.avatarUrl)
                : item.sender?.avatarUrl
                ? resolveFileUrl(item.sender.avatarUrl)
                : null;
              const dateLabel = item.createdAt
                ? new Date(item.createdAt).toLocaleDateString('vi-VN', {
                    day: 'numeric',
                    month: 'short',
                  })
                : '';
              const contentText = String(item.content || '');
              const urlMatch = contentText.match(/https?:\/\/\S+/i);
              const imgUri =
                item.fileUrl && isImageAttachment(item) ? resolveFileUrl(item.fileUrl) : null;

              return (
                <View style={styles.pinnedItemWrap}>
                  <View style={styles.pinnedMetaRow}>
                    <Text style={styles.pinnedSenderName}>{senderName}</Text>
                    <Text style={styles.pinnedDateText}>{dateLabel}</Text>
                  </View>
                  <View style={styles.pinnedContentRow}>
                    {senderAvatar ? (
                      <Image source={{ uri: senderAvatar }} style={styles.pinnedAvatar} />
                    ) : (
                      <View style={styles.pinnedAvatarFallback}>
                        <Text style={styles.pinnedAvatarInitials}>
                          {renderInitials(senderName)}
                        </Text>
                      </View>
                    )}

                    <Pressable
                      style={styles.pinnedBubble}
                      onPress={() => {
                        if (urlMatch?.[0]) {
                          void Linking.openURL(urlMatch[0]);
                        } else if (imgUri) {
                          setZoomUri(imgUri);
                        } else if (onJumpToMessage) {
                          handleCloseModal();
                          onJumpToMessage(item.id);
                        }
                      }}
                    >
                      <View style={styles.pinnedPinBadge}>
                        <MaterialCommunityIcons name="pin" size={13} color="#EF4444" />
                      </View>
                      {imgUri ? (
                        <Image
                          source={{ uri: imgUri }}
                          style={styles.pinnedThumbImg}
                          resizeMode="cover"
                        />
                      ) : null}
                      {contentText ? (
                        <Text
                          style={[
                            styles.pinnedBubbleText,
                            urlMatch ? styles.pinnedBubbleLink : null,
                          ]}
                        >
                          {contentText}
                        </Text>
                      ) : !imgUri ? (
                        <Text style={styles.pinnedBubbleText}>
                          {item.fileName || '[Tệp đính kèm]'}
                        </Text>
                      ) : null}
                    </Pressable>

                    <Pressable
                      style={styles.pinnedChevronBtn}
                      hitSlop={10}
                      onPress={() =>
                        CustomAlert.alert('Tin nhắn đã ghim', 'Bạn muốn bỏ ghim tin nhắn này?', [
                          { text: 'Đóng', style: 'cancel' },
                          {
                            text: 'Bỏ ghim',
                            style: 'destructive',
                            onPress: () => togglePinMutation.mutate(item.id),
                          },
                        ])
                      }
                    >
                      <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
                    </Pressable>
                  </View>
                </View>
              );
            }}
          />
        )}

        {/* SubView: Add Members (Messenger Style) */}
        {subView === 'ADD_MEMBERS' && (
          <View style={{ flex: 1, backgroundColor: '#FFFFFF' }}>
            <View style={styles.newGroupTopArea}>
              <View style={styles.pillSearchBox}>
                <MaterialCommunityIcons name="magnify" size={19} color="#64748B" />
                <TextInput
                  style={styles.pillSearchInput}
                  value={addSearch}
                  onChangeText={setAddSearch}
                  placeholder="Tìm kiếm"
                  placeholderTextColor="#94A3B8"
                />
              </View>

              {selectedAddIds.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.selectedStrip}
                >
                  {allEmployees
                    .filter((e: any) => selectedAddIds.includes(e.id))
                    .map((e: any) => {
                      const fullName = e.profile?.fullName || e.fullName || e.userCode || '';
                      const avatarUri = e.profile?.avatarUrl
                        ? resolveFileUrl(e.profile.avatarUrl)
                        : e.avatarUrl
                        ? resolveFileUrl(e.avatarUrl)
                        : null;
                      return (
                        <View key={e.id} style={styles.selectedAvatarTile}>
                          <View style={styles.selectedAvatarBox}>
                            {avatarUri ? (
                              <Image source={{ uri: avatarUri }} style={styles.selectedAvatarImg} />
                            ) : (
                              <View style={styles.selectedAvatarFallback}>
                                <Text style={styles.memberAvatarInitials}>
                                  {renderInitials(fullName)}
                                </Text>
                              </View>
                            )}
                            <Pressable
                              style={styles.removeSelectedBadge}
                              hitSlop={6}
                              onPress={() =>
                                setSelectedAddIds((prev) => prev.filter((id) => id !== e.id))
                              }
                            >
                              <MaterialCommunityIcons name="close" size={12} color="#FFFFFF" />
                            </Pressable>
                          </View>
                          <Text style={styles.selectedAvatarName} numberOfLines={2}>
                            {fullName}
                          </Text>
                        </View>
                      );
                    })}
                </ScrollView>
              )}
            </View>

            <Text style={styles.suggestSectionLabel}>Gợi ý</Text>
            <FlatList
              data={candidateToAdd}
              keyExtractor={(item: any) => item.id}
              contentContainerStyle={{ paddingBottom: 24 }}
              ListEmptyComponent={
                <Text style={styles.emptyHint}>Không còn nhân viên nào để thêm.</Text>
              }
              renderItem={({ item }: any) => {
                const selected = selectedAddIds.includes(item.id);
                const name = item.profile?.fullName || item.fullName || item.userCode;
                const avatarUri = item.profile?.avatarUrl
                  ? resolveFileUrl(item.profile.avatarUrl)
                  : item.avatarUrl
                  ? resolveFileUrl(item.avatarUrl)
                  : null;
                const isOnline = getStatus(item.id).isOnline;
                return (
                  <Pressable
                    style={styles.suggestRow}
                    onPress={() =>
                      setSelectedAddIds((prev) =>
                        selected ? prev.filter((id) => id !== item.id) : [...prev, item.id],
                      )
                    }
                  >
                    <View style={styles.listAvatarBox}>
                      {avatarUri ? (
                        <Image source={{ uri: avatarUri }} style={styles.listAvatarImg} />
                      ) : (
                        <View style={styles.listAvatarFallback}>
                          <Text style={styles.memberAvatarInitials}>
                            {renderInitials(name)}
                          </Text>
                        </View>
                      )}
                      {isOnline && <View style={styles.onlineDotSmall} />}
                    </View>
                    <Text style={[styles.listRowTitle, { flex: 1 }]} numberOfLines={1}>
                      {name}
                    </Text>
                    <View style={[styles.radioCircle, selected && styles.radioCircleSelected]}>
                      {selected && (
                        <MaterialCommunityIcons name="check" size={15} color="#FFFFFF" />
                      )}
                    </View>
                  </Pressable>
                );
              }}
            />
          </View>
        )}

        {/* SubView: Rename / Change Avatar */}
        {subView === 'RENAME' && (
          <View style={{ padding: 20, gap: 16 }}>
            <Pressable
              style={styles.changeAvatarBtn}
              onPress={() => void handlePickGroupAvatar()}
              disabled={uploadingAvatar}
            >
              {uploadingAvatar ? (
                <ActivityIndicator color="#102739" />
              ) : (
                <>
                  <MaterialCommunityIcons name="camera-outline" size={20} color="#102739" />
                  <Text style={styles.changeAvatarText}>Chọn ảnh đại diện nhóm mới</Text>
                </>
              )}
            </Pressable>

            <TextInput
              style={styles.renameInput}
              value={renameText}
              onChangeText={setRenameText}
              placeholder="Nhập tên nhóm mới"
              placeholderTextColor="#94A3B8"
            />
            <Pressable
              style={styles.saveRenameBtn}
              onPress={() => void handleSaveRename()}
              disabled={updateGroupMutation.isPending}
            >
              {updateGroupMutation.isPending ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.saveRenameBtnText}>Lưu tên nhóm</Text>
              )}
            </Pressable>
          </View>
        )}

        {/* SubView: Theme & Background Picker */}
        {subView === 'THEME' && (
          <ScrollView contentContainerStyle={styles.notifScrollBody}>
            <Text style={styles.notifSectionTitle}>Hình nền tùy chỉnh</Text>
            <View style={styles.groupCard}>
              <Pressable
                style={[styles.actionRow, !localBgUrl && styles.actionRowLast]}
                onPress={() => void handlePickBackgroundImage()}
                disabled={uploadingBg}
              >
                <View style={styles.rowIconWrap}>
                  {uploadingBg ? (
                    <ActivityIndicator size="small" color="#0084FF" />
                  ) : (
                    <MaterialCommunityIcons name="image-plus" size={21} color="#0084FF" />
                  )}
                </View>
                <Text style={[styles.actionRowText, { color: '#0084FF' }]}>
                  Chọn ảnh từ thư viện
                </Text>
                <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
              </Pressable>

              {localBgUrl ? (
                <Pressable
                  style={[styles.actionRow, styles.actionRowLast]}
                  onPress={() => void handleClearBackground()}
                >
                  <View style={styles.rowIconWrap}>
                    <MaterialCommunityIcons name="image-off-outline" size={20} color="#DC2626" />
                  </View>
                  <Text style={[styles.actionRowText, { color: '#DC2626' }]}>
                    Gỡ ảnh nền hiện tại
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {localBgUrl ? (
              <View style={styles.bgPreviewCard}>
                <Image
                  source={{ uri: resolveFileUrl(localBgUrl) || undefined }}
                  style={styles.bgPreviewImg}
                  resizeMode="cover"
                />
                <Text style={styles.bgPreviewCaption}>Ảnh nền đang áp dụng cho cả nhóm</Text>
              </View>
            ) : null}

            <Text style={styles.notifSectionTitle}>Chủ đề có sẵn</Text>
            <View style={styles.themeGrid}>
              {CHAT_THEME_PRESETS.map((preset) => {
                const isSelected = !localBgUrl && activeTheme.key === preset.key;
                return (
                  <Pressable
                    key={preset.key}
                    style={[styles.themeCard, isSelected && styles.themeCardSelected]}
                    onPress={() => void handleSelectThemePreset(preset.key)}
                  >
                    <LinearGradient
                      colors={preset.gradientColors}
                      style={styles.themeCircle}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                    >
                      <View
                        style={[
                          styles.themeBubbleAccent,
                          { backgroundColor: preset.myBubbleColor },
                        ]}
                      />
                      {isSelected && (
                        <View style={styles.themeCheckBadge}>
                          <MaterialCommunityIcons name="check" size={14} color="#FFFFFF" />
                        </View>
                      )}
                    </LinearGradient>
                    <Text style={styles.themeLabel} numberOfLines={1}>
                      {preset.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        )}

        {/* SubView: Notifications & Sound (Messenger Style) */}
        {subView === 'NOTIFICATIONS' && (
          <ScrollView contentContainerStyle={styles.notifScrollBody}>
            <View style={styles.groupCard}>
              <View style={[styles.actionRow, styles.actionRowLast]}>
                <Text style={styles.actionRowText}>Tắt thông báo</Text>
                <Switch
                  value={isMuted}
                  onValueChange={(muted) => {
                    toggleMuteMutation.mutate(muted);
                    setNotifMode(muted ? 'NONE' : 'ALL');
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#0084FF' }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </View>
            <Text style={styles.notifHelperText}>
              Khi bật cài đặt này, bạn sẽ không nhận được thông báo về tin nhắn hoặc cuộc gọi.
            </Text>

            <Text style={styles.notifSectionTitle}>Thông báo về tin nhắn</Text>
            <View style={styles.groupCard}>
              {(
                [
                  { key: 'ALL', label: 'Tất cả' },
                  { key: 'MENTIONS', label: 'Lượt nhắc và phản hồi' },
                  { key: 'NONE', label: 'Không thông báo' },
                ] as const
              ).map((opt, idx, arr) => {
                const active = isMuted ? opt.key === 'NONE' : notifMode === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    style={[
                      styles.actionRow,
                      idx === arr.length - 1 && styles.actionRowLast,
                    ]}
                    onPress={() => {
                      setNotifMode(opt.key);
                      if (opt.key === 'NONE' && !isMuted) {
                        toggleMuteMutation.mutate(true);
                      } else if (opt.key !== 'NONE' && isMuted) {
                        toggleMuteMutation.mutate(false);
                      }
                    }}
                  >
                    <Text style={styles.actionRowText}>{opt.label}</Text>
                    {active && (
                      <MaterialCommunityIcons name="check" size={20} color="#0084FF" />
                    )}
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.notifSectionTitle}>Tắt thông báo về</Text>
            <View style={styles.groupCard}>
              <View style={[styles.actionRow, styles.actionRowLast]}>
                <Text style={styles.actionRowText}>Cuộc gọi</Text>
                <Switch
                  value={muteCalls}
                  onValueChange={setMuteCalls}
                  trackColor={{ false: '#CBD5E1', true: '#0084FF' }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </View>

            <Text style={styles.notifSectionTitle}>Âm thanh thông báo</Text>
            <View style={styles.groupCard}>
              <Pressable
                style={[styles.actionRow, styles.actionRowLast]}
                onPress={() =>
                  CustomAlert.alert('Âm báo tin nhắn', 'Chọn âm thanh thông báo cho đoạn chat', [
                    { text: 'Pop Ding', onPress: () => setNotifSound('Pop Ding') },
                    { text: 'Mặc định', onPress: () => setNotifSound('Mặc định') },
                    { text: 'Chime', onPress: () => setNotifSound('Chime') },
                    { text: 'Im lặng', onPress: () => setNotifSound('Im lặng') },
                    { text: 'Đóng', style: 'cancel' },
                  ])
                }
              >
                <Text style={styles.actionRowText}>Âm báo tin nhắn</Text>
                <Text style={styles.actionRowValue}>{notifSound}</Text>
                <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
              </Pressable>
            </View>
          </ScrollView>
        )}

        {/* SubView: Create New Group (Messenger Style) */}
        {subView === 'CREATE_GROUP' && (
          <View style={{ flex: 1, backgroundColor: '#FFFFFF' }}>
            <View style={styles.newGroupTopArea}>
              <TextInput
                style={styles.newGroupNameInput}
                value={newGroupName}
                onChangeText={setNewGroupName}
                placeholder="Tên nhóm (không bắt buộc)"
                placeholderTextColor="#94A3B8"
              />
              <View style={styles.pillSearchBox}>
                <MaterialCommunityIcons name="magnify" size={19} color="#64748B" />
                <TextInput
                  style={styles.pillSearchInput}
                  value={newGroupSearch}
                  onChangeText={setNewGroupSearch}
                  placeholder="Tìm kiếm"
                  placeholderTextColor="#94A3B8"
                />
              </View>

              {newGroupMemberIds.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.selectedStrip}
                >
                  {allEmployees
                    .filter((e: any) => newGroupMemberIds.includes(e.id))
                    .map((e: any) => {
                      const fullName = e.profile?.fullName || e.fullName || e.userCode || '';
                      const avatarUri = e.profile?.avatarUrl
                        ? resolveFileUrl(e.profile.avatarUrl)
                        : e.avatarUrl
                        ? resolveFileUrl(e.avatarUrl)
                        : null;
                      return (
                        <View key={e.id} style={styles.selectedAvatarTile}>
                          <View style={styles.selectedAvatarBox}>
                            {avatarUri ? (
                              <Image source={{ uri: avatarUri }} style={styles.selectedAvatarImg} />
                            ) : (
                              <View style={styles.selectedAvatarFallback}>
                                <Text style={styles.memberAvatarInitials}>
                                  {renderInitials(fullName)}
                                </Text>
                              </View>
                            )}
                            <Pressable
                              style={styles.removeSelectedBadge}
                              hitSlop={6}
                              onPress={() =>
                                setNewGroupMemberIds((prev) => prev.filter((id) => id !== e.id))
                              }
                            >
                              <MaterialCommunityIcons name="close" size={12} color="#FFFFFF" />
                            </Pressable>
                          </View>
                          <Text style={styles.selectedAvatarName} numberOfLines={2}>
                            {fullName}
                          </Text>
                        </View>
                      );
                    })}
                </ScrollView>
              )}
            </View>

            <Text style={styles.suggestSectionLabel}>Gợi ý</Text>
            <FlatList
              data={candidateForNewGroup}
              keyExtractor={(item: any) => item.id}
              contentContainerStyle={{ paddingBottom: 24 }}
              renderItem={({ item }: any) => {
                const selected = newGroupMemberIds.includes(item.id);
                const name = item.profile?.fullName || item.fullName || item.userCode;
                const avatarUri = item.profile?.avatarUrl
                  ? resolveFileUrl(item.profile.avatarUrl)
                  : item.avatarUrl
                  ? resolveFileUrl(item.avatarUrl)
                  : null;
                const isOnline = getStatus(item.id).isOnline;
                return (
                  <Pressable
                    style={styles.suggestRow}
                    onPress={() =>
                      setNewGroupMemberIds((prev) =>
                        selected ? prev.filter((id) => id !== item.id) : [...prev, item.id],
                      )
                    }
                  >
                    <View style={styles.listAvatarBox}>
                      {avatarUri ? (
                        <Image source={{ uri: avatarUri }} style={styles.listAvatarImg} />
                      ) : (
                        <View style={styles.listAvatarFallback}>
                          <Text style={styles.memberAvatarInitials}>
                            {renderInitials(name)}
                          </Text>
                        </View>
                      )}
                      {isOnline && <View style={styles.onlineDotSmall} />}
                    </View>
                    <Text style={[styles.listRowTitle, { flex: 1 }]} numberOfLines={1}>
                      {name}
                    </Text>
                    <View style={[styles.radioCircle, selected && styles.radioCircleSelected]}>
                      {selected && (
                        <MaterialCommunityIcons name="check" size={15} color="#FFFFFF" />
                      )}
                    </View>
                  </Pressable>
                );
              }}
            />
          </View>
        )}

        <ImageView
          images={zoomUri ? [{ uri: zoomUri }] : []}
          imageIndex={0}
          visible={Boolean(zoomUri)}
          onRequestClose={() => setZoomUri(null)}
          swipeToCloseEnabled
          doubleTapToZoomEnabled
        />

        {/* In-modal Bottom Action Sheet for Managing Group Members */}
        {managingMember && (
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => setManagingMember(null)}
          >
            <Pressable style={styles.sheetBox} onPress={(e) => e.stopPropagation?.()}>
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle}>{managingMember.fullName}</Text>
                <Text style={styles.sheetSubtitle}>Quản lý thành viên trong nhóm</Text>
              </View>

              {managingMember.role !== 'ADMIN' ? (
                <Pressable
                  style={styles.sheetActionBtn}
                  onPress={async () => {
                    const target = managingMember;
                    setManagingMember(null);
                    try {
                      await updateMemberRoleMutation.mutateAsync({
                        memberId: target.id,
                        role: 'ADMIN',
                      });
                      Alert.alert('Thành công', `Đã cấp quyền quản trị viên cho ${target.fullName}.`);
                    } catch (err: any) {
                      Alert.alert(
                        'Lỗi',
                        err?.response?.data?.message || 'Không thể cấp quyền quản trị viên',
                      );
                    }
                  }}
                >
                  <MaterialCommunityIcons name="shield-account-outline" size={21} color="#0084FF" />
                  <Text style={styles.sheetActionText}>Chỉ định làm quản trị viên</Text>
                </Pressable>
              ) : !managingMember.isCreator && isCurrentUserCreator ? (
                <Pressable
                  style={styles.sheetActionBtn}
                  onPress={async () => {
                    const target = managingMember;
                    setManagingMember(null);
                    try {
                      await updateMemberRoleMutation.mutateAsync({
                        memberId: target.id,
                        role: 'MEMBER',
                      });
                      Alert.alert('Thành công', `Đã gỡ quyền quản trị viên của ${target.fullName}.`);
                    } catch (err: any) {
                      Alert.alert(
                        'Lỗi',
                        err?.response?.data?.message || 'Không thể gỡ quyền quản trị viên',
                      );
                    }
                  }}
                >
                  <MaterialCommunityIcons name="shield-off-outline" size={21} color="#F59E0B" />
                  <Text style={styles.sheetActionText}>Gỡ quyền quản trị viên</Text>
                </Pressable>
              ) : null}

              {isCurrentUserCreator && !managingMember.isCreator && (
                <Pressable
                  style={styles.sheetActionBtn}
                  onPress={() => {
                    const target = managingMember;
                    setManagingMember(null);
                    Alert.alert(
                      'Chuyển quyền trưởng nhóm',
                      `Chuyển quyền trưởng nhóm cho "${target.fullName}"? Bạn sẽ trở thành thành viên thường.`,
                      [
                        { text: 'Hủy', style: 'cancel' },
                        {
                          text: 'Chuyển quyền',
                          onPress: async () => {
                            try {
                              await transferOwnershipMutation.mutateAsync(target.id);
                              Alert.alert(
                                'Thành công',
                                `Đã chuyển quyền trưởng nhóm cho ${target.fullName}.`,
                              );
                            } catch (err: any) {
                              Alert.alert(
                                'Lỗi',
                                err?.response?.data?.message || 'Không thể chuyển quyền trưởng nhóm',
                              );
                            }
                          },
                        },
                      ],
                    );
                  }}
                >
                  <MaterialCommunityIcons name="crown-outline" size={21} color="#B45309" />
                  <Text style={styles.sheetActionText}>Chuyển quyền trưởng nhóm</Text>
                </Pressable>
              )}

              {!managingMember.isCreator &&
                (managingMember.role !== 'ADMIN' || isCurrentUserCreator) && (
                  <Pressable
                    style={styles.sheetActionBtn}
                    onPress={() => {
                      const target = managingMember;
                      setManagingMember(null);
                      Alert.alert(
                        'Xóa thành viên',
                        `Bạn có chắc muốn xóa "${target.fullName}" khỏi nhóm "${groupName}"?`,
                        [
                          { text: 'Hủy', style: 'cancel' },
                          {
                            text: 'Xóa',
                            style: 'destructive',
                            onPress: async () => {
                              try {
                                await removeMemberMutation.mutateAsync(target.id);
                              } catch (err: any) {
                                Alert.alert(
                                  'Lỗi',
                                  err?.response?.data?.message || 'Không thể xóa thành viên',
                                );
                              }
                            },
                          },
                        ],
                      );
                    }}
                  >
                    <MaterialCommunityIcons name="account-remove-outline" size={21} color="#DC2626" />
                    <Text style={[styles.sheetActionText, { color: '#DC2626' }]}>
                      Xóa khỏi nhóm
                    </Text>
                  </Pressable>
                )}

              <Pressable
                style={[styles.sheetActionBtn, styles.sheetCancelBtn]}
                onPress={() => setManagingMember(null)}
              >
                <Text style={[styles.sheetActionText, { textAlign: 'center', flex: 1, fontWeight: '700' }]}>
                  Đóng
                </Text>
              </Pressable>
            </Pressable>
          </Pressable>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F2F4F7' },
  mainTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 2,
    backgroundColor: '#F2F4F7',
  },
  subTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: 'transparent',
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  topBarTitle: { fontSize: 16.5, fontWeight: '700', color: '#0F172A', flex: 1, textAlign: 'center' },
  headerTextBtn: { fontSize: 15.5, color: '#0084FF', fontWeight: '500', paddingHorizontal: 4 },
  scrollBody: { paddingBottom: 40 },
  heroSection: { alignItems: 'center', paddingTop: 4, paddingBottom: 14 },
  heroAvatarWrapper: { position: 'relative', marginBottom: 12 },
  heroAvatarRing: {
    width: 92,
    height: 92,
    borderRadius: 46,
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
  },
  heroAvatarImage: { width: 92, height: 92 },
  heroAvatarFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  heroOnlineDot: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#22C55E',
    borderWidth: 3,
    borderColor: '#F2F4F7',
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0F172A',
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  heroEditLink: { fontSize: 14, fontWeight: '600', color: '#0084FF', marginTop: 6 },
  quickActionsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 18,
    marginTop: 20,
    paddingHorizontal: 16,
  },
  quickActionItem: { alignItems: 'center', gap: 6, width: 68 },
  quickActionCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#E4E6EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickActionCircleActive: { backgroundColor: '#FEE2E2' },
  quickActionLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#334155',
    textAlign: 'center',
  },
  sectionBlock: { marginTop: 18, paddingHorizontal: 16 },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  sectionActionLink: { fontSize: 14, fontWeight: '600', color: '#0084FF' },
  sectionLabel: { fontSize: 14.5, fontWeight: '600', color: '#475569', marginBottom: 8 },
  membersStrip: { gap: 14, paddingVertical: 2 },
  memberAvatarTile: { alignItems: 'center', width: 62 },
  memberAvatarBox: { width: 58, height: 58, borderRadius: 29, position: 'relative' },
  memberAvatarImg: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#E2E8F0' },
  memberAvatarFallback: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberAvatarInitials: { fontSize: 16, fontWeight: '700', color: '#102739' },
  onlineDot: {
    position: 'absolute',
    bottom: 1,
    right: 1,
    width: 15,
    height: 15,
    borderRadius: 7.5,
    backgroundColor: '#22C55E',
    borderWidth: 2.5,
    borderColor: '#F2F4F7',
  },
  onlineDotSmall: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 11,
    height: 11,
    borderRadius: 5.5,
    backgroundColor: '#22C55E',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  memberShortName: {
    fontSize: 12.5,
    color: '#334155',
    marginTop: 6,
    fontWeight: '500',
    textAlign: 'center',
  },
  groupCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    overflow: 'hidden',
  },
  rowIconWrap: { width: 26, alignItems: 'center', justifyContent: 'center' },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
  },
  actionRowLast: { borderBottomWidth: 0 },
  actionRowText: { flex: 1, fontSize: 15, fontWeight: '500', color: '#0F172A' },
  actionRowValue: { fontSize: 13.5, color: '#64748B', fontWeight: '500' },
  mediaGridCell: {
    width: '32.3%',
    aspectRatio: 1,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
  },
  mediaGridImg: { width: '100%', height: '100%' },
  emptyHint: { fontSize: 13.5, color: '#64748B', textAlign: 'center', paddingVertical: 20 },
  listPad: { padding: 14, gap: 8 },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    padding: 12,
    borderRadius: 12,
  },
  listAvatarBox: { width: 42, height: 42, position: 'relative' },
  listAvatarImg: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#E2E8F0' },
  listAvatarFallback: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  listRowTitle: { fontSize: 14.5, fontWeight: '600', color: '#0F172A' },
  listRowSub: { fontSize: 12.5, color: '#64748B', marginTop: 2 },
  tabRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: 'transparent',
  },
  tabPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#E4E6EB',
    alignItems: 'center',
  },
  tabPillActive: { backgroundColor: '#102739' },
  tabPillText: { fontSize: 12.5, fontWeight: '600', color: '#475569' },
  tabPillTextActive: { color: '#FFFFFF' },
  searchBarRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: 'transparent',
  },
  createGroupHeader: {
    gap: 10,
    padding: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
  },
  searchInput: {
    flex: 1,
    height: 42,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 14,
    color: '#0F172A',
  },
  renameInput: {
    height: 46,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#0F172A',
  },
  searchBtn: {
    backgroundColor: '#102739',
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
    height: 42,
  },
  searchBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  changeAvatarBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 12,
  },
  changeAvatarText: { fontSize: 14, fontWeight: '600', color: '#102739' },
  saveRenameBtn: {
    backgroundColor: '#102739',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  saveRenameBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  // Notifications & Sound
  notifScrollBody: { padding: 16, paddingBottom: 32 },
  notifHelperText: {
    fontSize: 12.5,
    color: '#64748B',
    lineHeight: 17,
    marginTop: 8,
    marginHorizontal: 4,
  },
  notifSectionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
    marginTop: 20,
    marginBottom: 8,
    marginLeft: 4,
  },
  // Create New Group
  newGroupTopArea: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6, gap: 12 },
  newGroupNameInput: {
    fontSize: 16,
    color: '#0F172A',
    paddingVertical: 6,
  },
  pillSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 38,
  },
  pillSearchInput: { flex: 1, fontSize: 15, color: '#0F172A', paddingVertical: 0 },
  selectedStrip: { gap: 14, paddingTop: 6, paddingBottom: 4 },
  selectedAvatarTile: { alignItems: 'center', width: 64 },
  selectedAvatarBox: { width: 54, height: 54, position: 'relative' },
  selectedAvatarImg: { width: 54, height: 54, borderRadius: 27, backgroundColor: '#E2E8F0' },
  selectedAvatarFallback: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeSelectedBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#334155',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedAvatarName: {
    fontSize: 11.5,
    color: '#334155',
    textAlign: 'center',
    marginTop: 5,
    lineHeight: 15,
  },
  suggestSectionLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#64748B',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  suggestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  radioCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.8,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioCircleSelected: { backgroundColor: '#0084FF', borderColor: '#0084FF' },
  // Pinned Messages
  pinnedListPad: { padding: 16, gap: 16 },
  pinnedItemWrap: { gap: 4 },
  pinnedMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingLeft: 38,
    paddingRight: 28,
  },
  pinnedSenderName: { fontSize: 12.5, color: '#64748B', fontWeight: '500' },
  pinnedDateText: { fontSize: 12, color: '#94A3B8' },
  pinnedContentRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  pinnedAvatar: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#E2E8F0' },
  pinnedAvatarFallback: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinnedAvatarInitials: { fontSize: 10, fontWeight: '700', color: '#102739' },
  pinnedBubble: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    position: 'relative',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E2E8F0',
  },
  pinnedPinBadge: { position: 'absolute', top: -6, left: -4 },
  pinnedThumbImg: { width: '100%', height: 140, borderRadius: 10, marginBottom: 6 },
  pinnedBubbleText: { fontSize: 14.5, color: '#0F172A', lineHeight: 20 },
  pinnedBubbleLink: { color: '#0084FF', textDecorationLine: 'underline' },
  pinnedChevronBtn: { alignSelf: 'center', paddingLeft: 2 },
  // Theme picker
  themeDotMini: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
  },
  bgPreviewCard: {
    marginTop: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 10,
    alignItems: 'center',
    gap: 8,
  },
  bgPreviewImg: { width: '100%', height: 140, borderRadius: 12 },
  bgPreviewCaption: { fontSize: 12.5, color: '#64748B', fontWeight: '500' },
  themeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 4,
  },
  themeCard: {
    width: '23%',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  themeCardSelected: {
    borderColor: '#0084FF',
    backgroundColor: '#EFF6FF',
  },
  themeCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    position: 'relative',
  },
  themeBubbleAccent: {
    width: 22,
    height: 14,
    borderRadius: 7,
  },
  themeCheckBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#0084FF',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeLabel: { fontSize: 12, fontWeight: '600', color: '#334155', textAlign: 'center' },
  groupAdminBadge: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  groupAdminBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#0284C7',
  },
  transferAdminHint: {
    fontSize: 13.5,
    color: '#475569',
    lineHeight: 19,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
  },
  sheetBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
    zIndex: 999,
  },
  sheetBox: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 14,
    paddingBottom: 24,
    paddingHorizontal: 16,
    gap: 4,
  },
  sheetHeader: {
    alignItems: 'center',
    paddingBottom: 10,
    marginBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
  },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  sheetSubtitle: { fontSize: 12.5, color: '#64748B', marginTop: 2 },
  sheetActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  sheetActionText: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  sheetCancelBtn: {
    marginTop: 6,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
  },
});
