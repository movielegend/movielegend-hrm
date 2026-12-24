import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import ImageView from 'react-native-image-viewing';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import {
  searchGroupMessagesApi,
  useAddGroupMembers,
  useGroupMedia,
  useGroupSettings,
  useLeaveChatGroup,
  usePinnedMessages,
  useToggleMuteGroup,
  useTogglePinMessage,
  useUpdateChatGroup,
} from '../../hooks/useChat';
import { useEmployees } from '../../hooks/useEmployees';
import { uploadFile } from '../../api/uploads.api';
import { CustomAlert } from '../../components/CustomAlert';
import { resolveFileUrl } from '../../utils/url';
import { usePresence } from '../presence/usePresence';

interface GroupInfoModalProps {
  visible: boolean;
  onClose: () => void;
  groupId: string;
  groupName: string;
  groupType?: string;
  groupAvatarUrl?: string | null;
  members: Array<{ id: string; userCode?: string; fullName: string; avatarUrl?: string | null }>;
  messages?: any[];
  onOpenCreateGroup?: () => void;
}

type SubView = 'MAIN' | 'MEMBERS' | 'MEDIA' | 'SEARCH' | 'PINNED' | 'ADD_MEMBERS' | 'RENAME';

export function GroupInfoModal({
  visible,
  onClose,
  groupId,
  groupName,
  groupType = 'CUSTOM',
  groupAvatarUrl,
  members,
  messages = [],
  onOpenCreateGroup,
}: GroupInfoModalProps) {
  const router = useRouter();
  const { getStatus } = usePresence();

  const [subView, setSubView] = useState<SubView>('MAIN');
  const [mediaTab, setMediaTab] = useState<'IMAGE' | 'FILE' | 'LINK'>('IMAGE');
  const [zoomUri, setZoomUri] = useState<string | null>(null);

  const [renameText, setRenameText] = useState(groupName);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  const [selectedAddIds, setSelectedAddIds] = useState<string[]>([]);
  const [addSearch, setAddSearch] = useState('');

  const settingsQuery = useGroupSettings(groupId, visible);
  const mediaQuery = useGroupMedia(groupId, undefined, visible);
  const pinnedQuery = usePinnedMessages(groupId, visible && subView === 'PINNED');
  const employeesQuery = useEmployees({ limit: 200 });

  const updateGroupMutation = useUpdateChatGroup(groupId);
  const addMembersMutation = useAddGroupMembers(groupId);
  const leaveGroupMutation = useLeaveChatGroup(groupId);
  const toggleMuteMutation = useToggleMuteGroup(groupId);
  const togglePinMutation = useTogglePinMessage(groupId);

  const isDirect = groupType === 'DIRECT';
  const isMuted = Boolean(settingsQuery.data?.isMuted);
  const pinnedCount = settingsQuery.data?.pinnedCount ?? 0;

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

    // Expand IMAGE_ALBUM JSON array fileUrl into individual image entries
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
    () => allMediaItems.filter((m: any) => Boolean(m.content && /https?:\/\/\S+/i.test(m.content))),
    [allMediaItems],
  );

  const candidateToAdd = useMemo(() => {
    const existingIds = new Set(members.map((m) => m.id));
    const raw = Array.isArray(employeesQuery.data)
      ? employeesQuery.data
      : employeesQuery.data?.items ?? [];
    const q = addSearch.trim().toLowerCase();
    return raw
      .filter((e: any) => e?.id && !existingIds.has(e.id))
      .filter((e: any) => {
        if (!q) return true;
        const name = (e.profile?.fullName || e.fullName || e.userCode || '').toLowerCase();
        return name.includes(q);
      });
  }, [addSearch, employeesQuery.data, members]);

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

  const handleLeaveGroup = () => {
    CustomAlert.alert('Rời khỏi đoạn chat', `Bạn có chắc muốn rời khỏi nhóm "${groupName}"?`, [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Rời nhóm',
        style: 'destructive',
        onPress: async () => {
          try {
            await leaveGroupMutation.mutateAsync();
            handleCloseModal();
            router.back();
          } catch (err: any) {
            CustomAlert.alert('Lỗi', err?.response?.data?.message || 'Không thể rời nhóm');
          }
        },
      },
    ]);
  };

  const renderInitials = (name: string) =>
    name
      .split(' ')
      .filter(Boolean)
      .slice(-2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('');

  const resolvedGroupAvatar = groupAvatarUrl ? resolveFileUrl(groupAvatarUrl) : null;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleCloseModal}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        {/* Header Bar */}
        <View style={styles.topBar}>
          <Pressable
            onPress={() => (subView === 'MAIN' ? handleCloseModal() : setSubView('MAIN'))}
            hitSlop={10}
            style={styles.backBtn}
          >
            <MaterialCommunityIcons name="chevron-left" size={26} color="#0F172A" />
          </Pressable>
          <Text style={styles.topBarTitle} numberOfLines={1}>
            {subView === 'MAIN'
              ? 'Thông tin đoạn chat'
              : subView === 'MEMBERS'
              ? `Thành viên (${members.length})`
              : subView === 'MEDIA'
              ? 'File phương tiện, liên kết và file'
              : subView === 'SEARCH'
              ? 'Tìm kiếm trong đoạn chat'
              : subView === 'PINNED'
              ? 'Tin nhắn đã ghim'
              : subView === 'ADD_MEMBERS'
              ? 'Thêm thành viên'
              : 'Đổi tên hoặc ảnh nhóm'}
          </Text>
          <View style={{ width: 34 }} />
        </View>

        {subView === 'MAIN' && (
          <ScrollView contentContainerStyle={styles.scrollBody} showsVerticalScrollIndicator={false}>
            {/* Avatar & Group Title */}
            <View style={styles.heroSection}>
              <View style={styles.heroAvatarRing}>
                {resolvedGroupAvatar ? (
                  <Image source={{ uri: resolvedGroupAvatar }} style={styles.heroAvatarImage} />
                ) : (
                  <View style={styles.heroAvatarFallback}>
                    <MaterialCommunityIcons name="account-group" size={38} color="#102739" />
                  </View>
                )}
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

              {/* 4 Quick Action Circles */}
              <View style={styles.quickActionsRow}>
                {!isDirect && (
                  <Pressable
                    style={styles.quickActionItem}
                    onPress={() => setSubView('ADD_MEMBERS')}
                  >
                    <View style={styles.quickActionCircle}>
                      <MaterialCommunityIcons name="account-plus-outline" size={21} color="#0F172A" />
                    </View>
                    <Text style={styles.quickActionLabel}>Thêm</Text>
                  </Pressable>
                )}
                <Pressable style={styles.quickActionItem} onPress={() => setSubView('SEARCH')}>
                  <View style={styles.quickActionCircle}>
                    <MaterialCommunityIcons name="magnify" size={21} color="#0F172A" />
                  </View>
                  <Text style={styles.quickActionLabel}>Tìm kiếm</Text>
                </Pressable>
                <Pressable
                  style={styles.quickActionItem}
                  onPress={() => toggleMuteMutation.mutate(undefined)}
                >
                  <View style={[styles.quickActionCircle, isMuted && styles.quickActionCircleActive]}>
                    <MaterialCommunityIcons
                      name={isMuted ? 'bell-off-outline' : 'bell-outline'}
                      size={21}
                      color={isMuted ? '#DC2626' : '#0F172A'}
                    />
                  </View>
                  <Text style={styles.quickActionLabel}>{isMuted ? 'Đã tắt' : 'Thông báo'}</Text>
                </Pressable>
                {onOpenCreateGroup && (
                  <Pressable
                    style={styles.quickActionItem}
                    onPress={() => {
                      handleCloseModal();
                      onOpenCreateGroup();
                    }}
                  >
                    <View style={styles.quickActionCircle}>
                      <MaterialCommunityIcons name="account-multiple-plus-outline" size={21} color="#0F172A" />
                    </View>
                    <Text style={styles.quickActionLabel}>Tạo nhóm</Text>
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
                {members.slice(0, 12).map((m) => {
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

            {/* Media Preview Grid */}
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>Thông tin về đoạn chat</Text>
              </View>
              {imageItems.length > 0 ? (
                <View style={styles.mediaGrid}>
                  {imageItems.slice(0, 6).map((img: any) => {
                    const uri = resolveFileUrl(img.fileUrl);
                    return (
                      <Pressable
                        key={img.id}
                        style={styles.mediaGridCell}
                        onPress={() => uri && setZoomUri(uri)}
                      >
                        {uri ? (
                          <Image source={{ uri }} style={styles.mediaGridImg} resizeMode="cover" />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <Text style={styles.emptyHint}>Chưa có hình ảnh nào trong đoạn chat.</Text>
              )}

              <Pressable
                style={styles.menuRowCard}
                onPress={() => {
                  setMediaTab('IMAGE');
                  setSubView('MEDIA');
                }}
              >
                <MaterialCommunityIcons name="image-multiple-outline" size={20} color="#0F172A" />
                <Text style={styles.menuRowText}>File phương tiện, liên kết và file</Text>
                <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
              </Pressable>
            </View>

            {/* Actions List */}
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionLabelMuted}>Hành động</Text>
              <View style={styles.actionGroupCard}>
                <Pressable
                  style={styles.actionRow}
                  onPress={() => toggleMuteMutation.mutate(undefined)}
                >
                  <MaterialCommunityIcons
                    name={isMuted ? 'bell-off-outline' : 'bell-outline'}
                    size={20}
                    color="#0F172A"
                  />
                  <Text style={styles.actionRowText}>
                    {isMuted ? 'Bật thông báo về đoạn chat' : 'Tắt thông báo về đoạn chat'}
                  </Text>
                  <Text style={styles.actionRowValue}>{isMuted ? 'Đang tắt' : 'Đang bật'}</Text>
                </Pressable>

                <Pressable style={styles.actionRow} onPress={() => setSubView('PINNED')}>
                  <MaterialCommunityIcons name="pin-outline" size={20} color="#0F172A" />
                  <Text style={styles.actionRowText}>Tin nhắn đã ghim</Text>
                  <Text style={styles.actionRowValue}>{pinnedCount}</Text>
                  <MaterialCommunityIcons name="chevron-right" size={20} color="#94A3B8" />
                </Pressable>

                {groupType === 'CUSTOM' && (
                  <Pressable
                    style={[styles.actionRow, { borderBottomWidth: 0 }]}
                    onPress={handleLeaveGroup}
                  >
                    <MaterialCommunityIcons name="exit-to-app" size={20} color="#DC2626" />
                    <Text style={[styles.actionRowText, { color: '#DC2626' }]}>
                      Rời khỏi đoạn chat
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          </ScrollView>
        )}

        {/* SubView: Full Members List */}
        {subView === 'MEMBERS' && (
          <FlatList
            data={members}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listPad}
            renderItem={({ item }) => {
              const uri = item.avatarUrl ? resolveFileUrl(item.avatarUrl) : null;
              const isOnline = getStatus(item.id).isOnline;
              return (
                <View style={styles.listRow}>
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
                    <Text style={styles.listRowTitle}>{item.fullName}</Text>
                    <Text style={styles.listRowSub}>
                      {isOnline ? 'Đang hoạt động' : item.userCode || 'Thành viên'}
                    </Text>
                  </View>
                </View>
              );
            }}
          />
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

        {/* SubView: Pinned Messages */}
        {subView === 'PINNED' && (
          <FlatList
            data={pinnedQuery.data?.items ?? []}
            keyExtractor={(item: any) => item.id}
            contentContainerStyle={styles.listPad}
            ListEmptyComponent={<Text style={styles.emptyHint}>Chưa có tin nhắn nào được ghim.</Text>}
            renderItem={({ item }: any) => (
              <View style={styles.listRow}>
                <MaterialCommunityIcons name="pin" size={18} color="#D97706" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.listRowTitle}>
                    {item.sender?.profile?.fullName || item.sender?.userCode || 'Thành viên'}
                  </Text>
                  <Text style={styles.listRowSub}>{item.content || '[Tệp đính kèm]'}</Text>
                </View>
                <Pressable onPress={() => togglePinMutation.mutate(item.id)}>
                  <Text style={{ fontSize: 12, fontWeight: '600', color: '#DC2626' }}>Bỏ ghim</Text>
                </Pressable>
              </View>
            )}
          />
        )}

        {/* SubView: Add Members */}
        {subView === 'ADD_MEMBERS' && (
          <View style={{ flex: 1 }}>
            <View style={styles.searchBarRow}>
              <TextInput
                style={styles.searchInput}
                value={addSearch}
                onChangeText={setAddSearch}
                placeholder="Tìm nhân viên để thêm..."
                placeholderTextColor="#94A3B8"
              />
              <Pressable
                style={[styles.searchBtn, selectedAddIds.length === 0 && { opacity: 0.4 }]}
                disabled={selectedAddIds.length === 0 || addMembersMutation.isPending}
                onPress={() => void handleAddSelectedMembers()}
              >
                <Text style={styles.searchBtnText}>Thêm ({selectedAddIds.length})</Text>
              </Pressable>
            </View>
            <FlatList
              data={candidateToAdd}
              keyExtractor={(item: any) => item.id}
              contentContainerStyle={styles.listPad}
              renderItem={({ item }: any) => {
                const selected = selectedAddIds.includes(item.id);
                const name = item.profile?.fullName || item.fullName || item.userCode;
                return (
                  <Pressable
                    style={styles.listRow}
                    onPress={() =>
                      setSelectedAddIds((prev) =>
                        selected ? prev.filter((id) => id !== item.id) : [...prev, item.id],
                      )
                    }
                  >
                    <MaterialCommunityIcons
                      name={selected ? 'checkbox-marked' : 'checkbox-blank-outline'}
                      size={22}
                      color={selected ? '#102739' : '#94A3B8'}
                    />
                    <Text style={[styles.listRowTitle, { flex: 1 }]}>{name}</Text>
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

        <ImageView
          images={zoomUri ? [{ uri: zoomUri }] : []}
          imageIndex={0}
          visible={Boolean(zoomUri)}
          onRequestClose={() => setZoomUri(null)}
          swipeToCloseEnabled
          doubleTapToZoomEnabled
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  topBarTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A', flex: 1, textAlign: 'center' },
  scrollBody: { paddingBottom: 32 },
  heroSection: { alignItems: 'center', paddingTop: 22, paddingBottom: 18, backgroundColor: '#FFFFFF' },
  heroAvatarRing: { width: 84, height: 84, borderRadius: 42, overflow: 'hidden', backgroundColor: '#E2E8F0', marginBottom: 12 },
  heroAvatarImage: { width: 84, height: 84 },
  heroAvatarFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  heroTitle: { fontSize: 19, fontWeight: '800', color: '#0F172A', textAlign: 'center', paddingHorizontal: 24 },
  heroEditLink: { fontSize: 13.5, fontWeight: '600', color: '#2563EB', marginTop: 6 },
  quickActionsRow: { flexDirection: 'row', justifyContent: 'center', gap: 22, marginTop: 18 },
  quickActionItem: { alignItems: 'center', gap: 6, width: 62 },
  quickActionCircle: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  quickActionCircleActive: { backgroundColor: '#FEE2E2' },
  quickActionLabel: { fontSize: 12, fontWeight: '600', color: '#334155', textAlign: 'center' },
  sectionBlock: { marginTop: 14, paddingHorizontal: 16 },
  sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  sectionActionLink: { fontSize: 13.5, fontWeight: '600', color: '#2563EB' },
  sectionLabelMuted: { fontSize: 13, fontWeight: '600', color: '#64748B', marginBottom: 8 },
  membersStrip: { gap: 12, paddingVertical: 4 },
  memberAvatarTile: { alignItems: 'center', width: 58 },
  memberAvatarBox: { width: 50, height: 50, borderRadius: 25, position: 'relative' },
  memberAvatarImg: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#E2E8F0' },
  memberAvatarFallback: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  memberAvatarInitials: { fontSize: 15, fontWeight: '700', color: '#102739' },
  onlineDot: { position: 'absolute', bottom: 1, right: 1, width: 12, height: 12, borderRadius: 6, backgroundColor: '#22C55E', borderWidth: 2, borderColor: '#FFFFFF' },
  onlineDotSmall: { position: 'absolute', bottom: 0, right: 0, width: 10, height: 10, borderRadius: 5, backgroundColor: '#22C55E', borderWidth: 1.5, borderColor: '#FFFFFF' },
  memberShortName: { fontSize: 12, color: '#334155', marginTop: 5, fontWeight: '500' },
  mediaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginBottom: 10 },
  mediaGridCell: { width: '32.3%', aspectRatio: 1, borderRadius: 8, overflow: 'hidden', backgroundColor: '#E2E8F0' },
  mediaGridImg: { width: '100%', height: '100%' },
  emptyHint: { fontSize: 13, color: '#64748B', textAlign: 'center', paddingVertical: 16 },
  menuRowCard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFFFFF', paddingHorizontal: 14, paddingVertical: 13, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  menuRowText: { flex: 1, fontSize: 14.5, fontWeight: '600', color: '#0F172A' },
  actionGroupCard: { backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', overflow: 'hidden' },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  actionRowText: { flex: 1, fontSize: 14.5, fontWeight: '600', color: '#0F172A' },
  actionRowValue: { fontSize: 13, color: '#64748B', fontWeight: '600' },
  listPad: { padding: 14, gap: 8 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFFFF', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  listAvatarBox: { width: 42, height: 42, position: 'relative' },
  listAvatarImg: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#E2E8F0' },
  listAvatarFallback: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  listRowTitle: { fontSize: 14.5, fontWeight: '600', color: '#0F172A' },
  listRowSub: { fontSize: 12.5, color: '#64748B', marginTop: 2 },
  tabRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  tabPill: { flex: 1, paddingVertical: 8, borderRadius: 999, backgroundColor: '#F1F5F9', alignItems: 'center' },
  tabPillActive: { backgroundColor: '#102739' },
  tabPillText: { fontSize: 12.5, fontWeight: '600', color: '#475569' },
  tabPillTextActive: { color: '#FFFFFF' },
  searchBarRow: { flexDirection: 'row', gap: 8, padding: 14, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  searchInput: { flex: 1, height: 42, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingHorizontal: 12, fontSize: 14, color: '#0F172A' },
  renameInput: { height: 46, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingHorizontal: 14, fontSize: 15, color: '#0F172A' },
  searchBtn: { backgroundColor: '#102739', borderRadius: 10, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center' },
  searchBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  changeAvatarBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 12, paddingVertical: 12 },
  changeAvatarText: { fontSize: 14, fontWeight: '600', color: '#102739' },
  saveRenameBtn: { backgroundColor: '#102739', borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  saveRenameBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
