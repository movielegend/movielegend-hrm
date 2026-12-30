import React, { useState, useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useAuth } from '../../providers/AuthProvider';
import { useAppAlert } from '../../contexts/AlertContext';
import {
  DepartmentDocument,
  useDepartmentDocuments,
  useDeleteDepartmentDocument,
} from '../../api/department-documents.api';
import { getDepartments } from '../../api/departments.api';
import { useQuery } from '@tanstack/react-query';
import { EmptyState } from '../../components/EmptyState';
import { PdfViewerModal } from '../../components/PdfViewerModal';
import { SelectModal, SelectOption } from '../../components/SelectModal';
import { UploadDocumentModal } from './UploadDocumentModal';
import { DocumentDetailModal } from './DocumentDetailModal';
import { resolveFileUrl } from '../../utils/url';
import { roleBase } from '../../utils/notification-routing';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  formatFileSize,
  getFileBadgeInfo,
} from './document.utils';

export function DocumentListScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { showAlert, showConfirm } = useAppAlert();

  const [search, setSearch] = useState('');
  const [selectedScope, setSelectedScope] = useState<'ALL' | 'COMPANY' | 'DEPARTMENT' | 'PERSONAL'>('ALL');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedDeptId, setSelectedDeptId] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');

  // Modals state
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [selectedDocDetail, setSelectedDocDetail] = useState<DepartmentDocument | null>(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [pdfPreviewTitle, setPdfPreviewTitle] = useState<string>('Xem tài liệu');

  // Query documents
  const { data, isLoading, refetch, isRefetching } = useDepartmentDocuments({
    scope: selectedScope === 'ALL' ? undefined : selectedScope,
    category: selectedCategory === 'ALL' ? undefined : selectedCategory,
    search: search.trim() || undefined,
    departmentId: selectedDeptId || undefined,
  });

  const deleteMutation = useDeleteDepartmentDocument();

  // Kiểm tra quyền
  const isHR = Boolean(user?.roles?.includes('HR'));
  const isGlobalAdmin =
    (user?.roles?.includes('ADMIN') &&
      user?.scopes?.some(
        (s: any) => s.role === 'ADMIN' && (s.scopeType === 'GLOBAL' || !s.scopeType)
      )) ||
    Boolean(user?.roles?.includes('SUPER_ADMIN'));
  const isRegionAdmin = Boolean(
    user?.roles?.includes('ADMIN') &&
      user?.scopes?.some((s: any) => s.role === 'ADMIN' && s.scopeType === 'REGION')
  );
  const isLeader = Boolean(user?.roles?.includes('LEADER'));

  const canManageAll = isGlobalAdmin || isHR;
  // Quyền đăng tài liệu: Admin Tổng, HR, Admin Miền, hoặc Leader
  const canUpload = canManageAll || isRegionAdmin || isLeader;

  // Danh sách phòng ban để lọc
  const { data: deptData } = useQuery({
    queryKey: ['departments'],
    queryFn: () => getDepartments({ limit: 100 }),
    enabled: !!(canManageAll || isRegionAdmin),
  });

  const deptOptions: SelectOption[] = useMemo(() => {
    const isRegionOnly = isRegionAdmin && !canManageAll;
    const defaultLabel = isRegionOnly ? 'Toàn miền (Tất cả phòng ban trong miền)' : 'Tất cả phòng ban';
    const opts: SelectOption[] = [{ id: '', value: '', label: defaultLabel }];

    let items = deptData?.items || [];
    if (isRegionOnly) {
      const regionIds =
        user?.scopes
          ?.filter((s: any) => s.role === 'ADMIN' && s.scopeType === 'REGION' && s.scopeId)
          .map((s: any) => s.scopeId) || [];
      items = items.filter((d) => d.branch?.region?.id && regionIds.includes(d.branch.region.id));
    }

    items.forEach((d) => {
      const branchName = d.branch?.name ? ` (${d.branch.name})` : '';
      opts.push({ id: d.id, value: d.id, label: `${d.name}${branchName}` });
    });
    return opts;
  }, [deptData, isRegionAdmin, canManageAll, user]);

  const getFullFileUrl = (url: string) => {
    if (!url) return '';
    const resolved = resolveFileUrl(url);
    if (resolved) return resolved;
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    return resolveFileUrl(url) || url;
  };

  const handleOpenDocument = async (doc: DepartmentDocument) => {
    const fullUrl = getFullFileUrl(doc.fileUrl);
    const fileName = doc.fileName || 'document';
    const isPdf = fileName.toLowerCase().endsWith('.pdf') || doc.mimeType?.includes('pdf');
    const isImage =
      /\.(jpg|jpeg|png|webp|gif|svg)$/i.test(fileName) || doc.mimeType?.startsWith('image/');

    if (isPdf || isImage) {
      setPdfPreviewTitle(doc.title);
      setPdfPreviewUrl(fullUrl);
      return;
    }

    if (Platform.OS === 'web') {
      try {
        const res = await fetch(fullUrl);
        if (!res.ok) throw new Error('Không thể tải tệp từ máy chủ');
        const blob = await res.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(blobUrl);
      } catch {
        window.open(fullUrl, '_blank');
      }
    } else {
      Linking.openURL(fullUrl).catch(() => {
        showAlert('Không thể mở', 'Không thể mở tệp này trên thiết bị.');
      });
    }
  };

  const categoryOptions: SelectOption[] = useMemo(
    () =>
      CATEGORIES.map((c) => ({
        id: c.value,
        value: c.value,
        label: c.value === 'ALL' ? 'Tất cả tài liệu' : c.label,
      })),
    [],
  );

  const selectedCategoryLabel = useMemo(() => {
    if (selectedCategory === 'ALL') return 'Tất cả tài liệu';
    return CATEGORY_LABELS[selectedCategory] || selectedCategory;
  }, [selectedCategory]);

  const displayDocuments = useMemo(() => {
    const rawItems = data?.items || [];
    let result: DepartmentDocument[];
    if (selectedDeptId) {
      result = [...rawItems];
    } else {
      const groupedMap = new Map<
        string,
        DepartmentDocument & { relatedDocIds?: string[]; isRegionWide?: boolean; regionName?: string }
      >();

      rawItems.forEach((doc) => {
        const groupKey = `${doc.fileUrl || doc.fileName}_${doc.title}_${doc.category}`;

        if (!groupedMap.has(groupKey)) {
          groupedMap.set(groupKey, {
            ...doc,
            relatedDocIds: [doc.id],
          });
        } else {
          const existing = groupedMap.get(groupKey)!;
          existing.relatedDocIds?.push(doc.id);
          existing.isRegionWide = true;
          if (!existing.regionName) {
            existing.regionName =
              doc.department?.branch?.region?.name || doc.department?.branch?.name;
          }
        }
      });

      result = Array.from(groupedMap.values());
    }

    return result.sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return sortOrder === 'desc' ? tb - ta : ta - tb;
    });
  }, [data?.items, selectedDeptId, sortOrder]);

  const handleDelete = (doc: DepartmentDocument) => {
    const relatedIds = (doc as any).relatedDocIds as string[] | undefined;
    const isMultiple = Boolean(relatedIds && relatedIds.length > 1);

    showConfirm({
      title: 'Xác nhận xóa',
      message: isMultiple
        ? `Tài liệu "${doc.title}" được áp dụng cho toàn miền (${relatedIds!.length} phòng ban). Bạn có chắc chắn muốn xóa khỏi toàn bộ các phòng ban không?`
        : `Bạn có chắc chắn muốn xóa tài liệu "${doc.title}" không?`,
      confirmLabel: 'Xóa',
      onConfirm: async () => {
        try {
          if (isMultiple && relatedIds) {
            await Promise.all(relatedIds.map((id) => deleteMutation.mutateAsync(id)));
          } else {
            await deleteMutation.mutateAsync(doc.id);
          }
          showAlert('Thành công', 'Đã xóa tài liệu thành công!');
          setSelectedDocDetail(null);
          void refetch();
        } catch (err: any) {
          showAlert('Lỗi', err.message || 'Không thể xóa tài liệu');
        }
      },
    });
  };

  const selectedDeptLabel = useMemo(() => {
    if (!selectedDeptId) return 'Tất cả phòng ban';
    return deptOptions.find((d) => d.value === selectedDeptId)?.label || 'Phòng ban';
  }, [selectedDeptId, deptOptions]);

  const renderDocumentItem = ({ item }: { item: DepartmentDocument }) => {
    const badgeInfo = getFileBadgeInfo(item.fileName, item.mimeType);
    const catLabel = CATEGORY_LABELS[item.category] || item.category || 'Chung';

    const isPersonalDoc = item.targetScope === 'USERS';
    const isRegionWide = Boolean((item as any).isRegionWide);
    const regionName = (item as any).regionName || item.department?.branch?.name || '';
    const recipientCount = item.recipients?.length ?? 0;
    const deptMainText = isPersonalDoc
      ? recipientCount > 1
        ? `Nhóm riêng · ${recipientCount} người nhận`
        : 'Gửi riêng cá nhân'
      : isRegionWide
      ? `Toàn miền · ${regionName}`
      : item.department
      ? `${item.department.name} · ${item.department.branch?.name ? `MOVIELEGEND · ${item.department.branch.name.toUpperCase()}` : 'MOVIELEGEND'}`
      : 'Toàn công ty';

    const fileSizeText = formatFileSize(item.fileSize);

    // Format date: DD/MM/YYYY
    const uploadDate = item.createdAt
      ? (() => {
          const d = new Date(item.createdAt);
          const day = String(d.getDate()).padStart(2, '0');
          const month = String(d.getMonth() + 1).padStart(2, '0');
          const year = d.getFullYear();
          return `${day}/${month}/${year}`;
        })()
      : '---';

    return (
      <View style={styles.card}>
        <View style={styles.cardTopRow}>
          {/* File Badge Square */}
          <View style={[styles.fileBadgeSquare, { backgroundColor: badgeInfo.bgColor }]}>
            <View style={[styles.fileBadgePill, { backgroundColor: badgeInfo.textColor }]}>
              <Text style={styles.fileBadgeSquareText}>{badgeInfo.label}</Text>
            </View>
          </View>

          {/* Details */}
          <View style={styles.cardInfoCol}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.docTitle} numberOfLines={2}>
                {item.title}
              </Text>
              <Pressable
                onPress={() => setSelectedDocDetail(item)}
                style={styles.moreOptionsBtn}
                hitSlop={8}
              >
                <Ionicons name="ellipsis-horizontal" size={18} color="#475569" />
              </Pressable>
            </View>

            {/* Category & Scope tags */}
            <View style={styles.categoryPillWrap}>
              <View style={styles.categoryPill}>
                <Text style={styles.categoryPillText}>{catLabel}</Text>
              </View>
              <View
                style={[
                  styles.categoryPill,
                  {
                    backgroundColor: isPersonalDoc
                      ? '#F3E8FF'
                      : !item.department && !isRegionWide
                      ? '#E0F2FE'
                      : '#EEF2FF',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.categoryPillText,
                    {
                      color: isPersonalDoc
                        ? '#7C3AED'
                        : !item.department && !isRegionWide
                        ? '#0284C7'
                        : '#4338CA',
                    },
                  ]}
                >
                  {isPersonalDoc ? 'Cá nhân' : !item.department && !isRegionWide ? 'Toàn công ty' : 'Phòng ban'}
                </Text>
              </View>
            </View>

            {/* File info & Date in one compact row */}
            <View style={styles.metaInlineRow}>
              <View style={styles.metaInlineItem}>
                <MaterialCommunityIcons name="file-document-outline" size={14} color="#64748B" />
                <Text style={styles.metaText}>
                  {badgeInfo.label} · {fileSizeText}
                </Text>
              </View>
              <View style={styles.metaInlineDivider} />
              <View style={styles.metaInlineItem}>
                <Ionicons name="calendar-outline" size={14} color="#64748B" />
                <Text style={styles.metaText}>{uploadDate}</Text>
              </View>
            </View>

            {/* Department / Recipient info (only for department or personal docs) */}
            {(isPersonalDoc || Boolean(item.department) || isRegionWide) && (
              <View style={styles.metaRow}>
                <MaterialCommunityIcons
                  name={isPersonalDoc ? 'account-multiple-outline' : 'office-building-outline'}
                  size={14}
                  color="#64748B"
                />
                <Text style={styles.metaText} numberOfLines={1}>
                  {deptMainText}
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* Action Buttons Row */}
        <View style={styles.cardActionsRow}>
          <Pressable style={styles.detailActionBtn} onPress={() => setSelectedDocDetail(item)}>
            <Ionicons name="information-circle-outline" size={17} color="#0F172A" />
            <Text style={styles.detailActionBtnText}>Chi tiết</Text>
          </Pressable>

          <View style={styles.cardActionsDivider} />

          <Pressable style={styles.viewActionBtn} onPress={() => handleOpenDocument(item)}>
            <Ionicons name="eye-outline" size={17} color="#FFFFFF" />
            <Text style={styles.viewActionBtnText}>Xem tệp</Text>
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#102739" translucent={false} />

      {/* ── Top Header (#102739) ── */}
      <View style={[styles.headerWrap, { paddingTop: Math.max(insets.top, 12) + 4 }]}>
        <View style={styles.headerMainRow}>
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace(`${roleBase(user)}/(tabs)` as any))}
            style={styles.backBtn}
            hitSlop={10}
            accessibilityLabel="Quay lại"
          >
            <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
          </Pressable>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerTitle}>Tài liệu nội bộ</Text>
            <Text style={styles.headerSubtitle}>Quy chế, biểu mẫu, tài liệu ca làm</Text>
          </View>
          <Pressable
            onPress={() => {
              if (canManageAll || isRegionAdmin) {
                setShowDeptModal(true);
              } else {
                setShowCategoryModal(true);
              }
            }}
            style={styles.headerActionBtn}
            hitSlop={10}
            accessibilityLabel="Bộ lọc"
          >
            <Ionicons name="settings-outline" size={22} color="#FFFFFF" />
          </Pressable>
        </View>
      </View>

      {/* ── Main Content Sheet ── */}
      <View style={styles.curvedSheet}>
        {/* Search Row + Filter Button */}
        <View style={styles.searchRow}>
          <View style={styles.searchBar}>
            <Ionicons name="search-outline" size={19} color="#64748B" />
            <TextInput
              style={styles.searchInput}
              value={search}
              onChangeText={setSearch}
              placeholder="Tìm tài liệu, biểu mẫu..."
              placeholderTextColor="#94A3B8"
            />
            {search ? (
              <Pressable onPress={() => setSearch('')} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color="#94A3B8" />
              </Pressable>
            ) : null}
          </View>

          <Pressable
            style={[styles.filterIconBtn, Boolean(selectedDeptId) && styles.filterIconBtnActive]}
            onPress={() => {
              if (canManageAll || isRegionAdmin) {
                setShowDeptModal(true);
              } else {
                setShowCategoryModal(true);
              }
            }}
            hitSlop={6}
          >
            <Ionicons
              name="options-outline"
              size={20}
              color={selectedDeptId ? '#FFFFFF' : '#0F172A'}
            />
          </Pressable>
        </View>

        {/* Scope Filter Underline Tabs (Tất cả / Toàn công ty / Phòng ban / Cá nhân) */}
        <View style={styles.scopeTabsBar}>
          {(
            [
              { key: 'ALL', label: 'Tất cả' },
              { key: 'COMPANY', label: 'Toàn công ty' },
              { key: 'DEPARTMENT', label: 'Phòng ban' },
              { key: 'PERSONAL', label: 'Cá nhân' },
            ] as const
          ).map((s) => {
            const active = selectedScope === s.key;
            return (
              <Pressable
                key={s.key}
                onPress={() => {
                  setSelectedScope(s.key);
                  if (s.key !== 'DEPARTMENT') setSelectedDeptId(null);
                }}
                style={styles.scopeTabItem}
              >
                <Text style={[styles.scopeTabText, active && styles.scopeTabTextActive]}>
                  {s.label}
                </Text>
                {active && <View style={styles.scopeTabIndicator} />}
              </Pressable>
            );
          })}
        </View>

        {/* Category Dropdown Row (Loại tài liệu) */}
        <View style={styles.categoryFilterRow}>
          <View style={styles.categoryFilterLabelGroup}>
            <Ionicons name="folder-outline" size={20} color="#0F172A" />
            <Text style={styles.categoryFilterLabel}>Loại tài liệu</Text>
          </View>
          <Pressable
            style={styles.categoryDropdownBtn}
            onPress={() => setShowCategoryModal(true)}
          >
            <Text style={styles.categoryDropdownText} numberOfLines={1}>
              {selectedCategoryLabel}
            </Text>
            <Ionicons name="chevron-down" size={18} color="#475569" />
          </Pressable>
        </View>

        {/* Active Department Filter Chip (if Admin/HR filtered a specific dept) */}
        {(canManageAll || isRegionAdmin) && selectedDeptId && (
          <View style={styles.activeDeptChipRow}>
            <Pressable
              style={styles.activeDeptChip}
              onPress={() => setSelectedDeptId(null)}
            >
              <MaterialCommunityIcons name="office-building-outline" size={14} color="#0369A1" />
              <Text style={styles.activeDeptChipText} numberOfLines={1}>
                {selectedDeptLabel}
              </Text>
              <Ionicons name="close-circle" size={15} color="#0284C7" />
            </Pressable>
          </View>
        )}

        {/* Section Header */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Danh sách tài liệu</Text>
          <View style={styles.sectionRightGroup}>
            <Text style={styles.sectionCountText}>{displayDocuments.length} tài liệu</Text>
            <View style={styles.sectionRightDivider} />
            <Pressable
              onPress={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
              style={styles.sortBtn}
              hitSlop={8}
              accessibilityLabel="Sắp xếp theo ngày"
            >
              <Ionicons name="swap-vertical" size={18} color="#0F172A" />
            </Pressable>
          </View>
        </View>

        {/* Documents List */}
        {isLoading && !isRefetching ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color="#102739" />
            <Text style={styles.loadingText}>Đang tải danh sách tài liệu...</Text>
          </View>
        ) : (
          <FlatList
            data={displayDocuments}
            keyExtractor={(item) => item.id}
            renderItem={renderDocumentItem}
            contentContainerStyle={[
              styles.listContent,
              canUpload && { paddingBottom: Math.max(insets.bottom, 16) + 72 },
            ]}
            refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} />}
            ListEmptyComponent={
              <EmptyState
                title="Chưa có tài liệu nào"
                message={
                  search || selectedCategory !== 'ALL' || selectedDeptId
                    ? 'Không tìm thấy tài liệu phù hợp với bộ lọc'
                    : 'Phòng ban của bạn chưa có tài liệu nào được đăng tải.'
                }
              />
            }
          />
        )}

        {/* Sticky Bottom Button: Thêm tài liệu */}
        {canUpload && (
          <View style={[styles.stickyFooterBar, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <Pressable style={styles.addDocBtn} onPress={() => setShowUploadModal(true)}>
              <Ionicons name="add" size={20} color="#FFFFFF" />
              <Text style={styles.addDocBtnText}>Thêm tài liệu</Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* Upload Modal */}
      <UploadDocumentModal
        visible={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        onSuccess={() => void refetch()}
        currentDepartmentId={selectedDeptId}
      />

      {/* Dept Filter Select Modal */}
      <SelectModal
        visible={showDeptModal}
        title="Lọc theo phòng ban"
        options={deptOptions}
        selectedValue={selectedDeptId || ''}
        onSelect={(opt: any) => {
          const val = typeof opt === 'string' ? opt : (opt.value ?? opt.id);
          setSelectedDeptId(val || null);
          setShowDeptModal(false);
        }}
        onClose={() => setShowDeptModal(false)}
      />

      {/* Category Select Modal */}
      <SelectModal
        visible={showCategoryModal}
        title="Chọn loại tài liệu"
        options={categoryOptions}
        selectedValue={selectedCategory}
        onSelect={(opt: any) => {
          const val = typeof opt === 'string' ? opt : (opt.value ?? opt.id);
          setSelectedCategory(val || 'ALL');
          setShowCategoryModal(false);
        }}
        onClose={() => setShowCategoryModal(false)}
      />

      {/* PDF Viewer Preview Modal */}
      <PdfViewerModal
        visible={!!pdfPreviewUrl}
        url={pdfPreviewUrl}
        title={pdfPreviewTitle}
        onClose={() => setPdfPreviewUrl(null)}
      />

      {/* Document Detail Modal */}
      <DocumentDetailModal
        visible={!!selectedDocDetail}
        document={selectedDocDetail}
        onClose={() => setSelectedDocDetail(null)}
        onOpenDocument={handleOpenDocument}
        onDelete={handleDelete}
        canDelete={canUpload}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#102739',
  },

  /* ── Header Wrap (#102739) ── */
  headerWrap: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    backgroundColor: '#102739',
  },
  headerMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActionBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 12,
    color: '#94B5CB',
    marginTop: 2,
    fontWeight: '500',
  },

  /* ── Main Content Sheet ── */
  curvedSheet: {
    flex: 1,
    backgroundColor: '#F4F7FA',
    overflow: 'hidden',
  },

  /* ── Search Row ── */
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginTop: 14,
    marginBottom: 8,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    height: 44,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
  },
  filterIconBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterIconBtnActive: {
    backgroundColor: '#102739',
    borderColor: '#102739',
  },

  /* ── Scope Underline Tabs ── */
  scopeTabsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  scopeTabItem: {
    paddingVertical: 10,
    paddingHorizontal: 4,
    position: 'relative',
  },
  scopeTabText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#64748B',
  },
  scopeTabTextActive: {
    fontWeight: '700',
    color: '#0F172A',
  },
  scopeTabIndicator: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 2.5,
    backgroundColor: '#102739',
    borderRadius: 2,
  },

  /* ── Category Dropdown Row ── */
  categoryFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginTop: 14,
    marginBottom: 14,
  },
  categoryFilterLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  categoryFilterLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#1E293B',
  },
  categoryDropdownBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 42,
    gap: 8,
  },
  categoryDropdownText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F172A',
  },
  activeDeptChipRow: {
    marginHorizontal: 16,
    marginBottom: 10,
    flexDirection: 'row',
  },
  activeDeptChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  activeDeptChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#0369A1',
    maxWidth: 240,
  },

  /* ── Section Header ── */
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  sectionRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sectionCountText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#475569',
  },
  sectionRightDivider: {
    width: 1,
    height: 14,
    backgroundColor: '#CBD5E1',
  },
  sortBtn: {
    padding: 2,
  },

  /* ── Loading ── */
  loadingBox: {
    paddingVertical: 40,
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    color: '#64748B',
  },

  /* ── Document Cards ── */
  listContent: {
    paddingBottom: 24,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  fileBadgeSquare: {
    width: 48,
    height: 52,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileBadgePill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
  },
  fileBadgeSquareText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  cardInfoCol: {
    flex: 1,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  docTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
    lineHeight: 20,
  },
  moreOptionsBtn: {
    padding: 2,
  },
  categoryPillWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
    marginBottom: 6,
  },
  categoryPill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  categoryPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#1E293B',
  },
  metaInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
  },
  metaInlineItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaInlineDivider: {
    width: 1,
    height: 12,
    backgroundColor: '#CBD5E1',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  metaText: {
    fontSize: 12.5,
    color: '#475569',
  },

  /* Actions Row */
  cardActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  detailActionBtn: {
    flex: 1,
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  detailActionBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  cardActionsDivider: {
    width: 1,
    height: 20,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 8,
  },
  viewActionBtn: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#102739',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  viewActionBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  /* ── Sticky Footer ── */
  stickyFooterBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  addDocBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#102739',
    height: 48,
    borderRadius: 12,
  },
  addDocBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
