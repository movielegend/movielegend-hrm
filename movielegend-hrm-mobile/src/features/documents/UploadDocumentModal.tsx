import React, { useState, useMemo } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../providers/AuthProvider';
import { useAppAlert } from '../../contexts/AlertContext';
import { getDepartments } from '../../api/departments.api';
import { useEmployees } from '../../hooks/useEmployees';
import { uploadFile } from '../../api/uploads.api';
import { useCreateDepartmentDocument } from '../../api/department-documents.api';
import { SelectModal, SelectOption } from '../../components/SelectModal';
import {
  CATEGORIES as ALL_CATEGORIES,
  CATEGORY_LABELS,
  formatFileSize,
  getFileBadgeInfo,
} from './document.utils';

interface Props {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
  currentDepartmentId?: string | null;
}

const CATEGORIES: SelectOption[] = ALL_CATEGORIES.filter((c) => c.value !== 'ALL').map((c) => ({
  id: c.value,
  value: c.value,
  label: c.label,
}));

export function UploadDocumentModal({ visible, onClose, onSuccess, currentDepartmentId }: Props) {
  const { user } = useAuth();
  const { showAlert } = useAppAlert();
  const createMutation = useCreateDepartmentDocument();
  const employeesQuery = useEmployees({ limit: 200 }, visible);

  const [selectedFile, setSelectedFile] = useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('QUY_DINH');
  const [selectedDeptId, setSelectedDeptId] = useState<string | null>(currentDepartmentId || null);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [deptSearchQuery, setDeptSearchQuery] = useState('');
  const [showMultiDeptPicker, setShowMultiDeptPicker] = useState(false);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [showRecipientPicker, setShowRecipientPicker] = useState(false);
  const [expandedDeptIds, setExpandedDeptIds] = useState<string[]>([]);

  const [isUploading, setIsUploading] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [showDeptModal, setShowDeptModal] = useState(false);

  // Lấy danh sách phòng ban mà user có quyền truy cập
  const { data: deptData } = useQuery({
    queryKey: ['departments'],
    queryFn: () => getDepartments({ limit: 100 }),
  });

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

  const canPostCompanyWide = isGlobalAdmin || isHR;

  const allowedDepartments = useMemo(() => {
    let items = deptData?.items || [];
    if (canPostCompanyWide) {
      return items;
    }
    if (isRegionAdmin) {
      const regionIds =
        user?.scopes
          ?.filter((s: any) => s.role === 'ADMIN' && s.scopeType === 'REGION' && s.scopeId)
          .map((s: any) => s.scopeId) || [];
      return items.filter((d) => d.branch?.region?.id && regionIds.includes(d.branch.region.id));
    }
    if (isLeader) {
      const leaderDeptIds =
        user?.scopes
          ?.filter((s: any) => s.role === 'LEADER' && s.scopeType === 'DEPARTMENT' && s.scopeId)
          .map((s: any) => s.scopeId) || [];
      return items.filter((d) => leaderDeptIds.includes(d.id) || d.leaderUserId === user?.id);
    }
    return items;
  }, [deptData, canPostCompanyWide, isRegionAdmin, isLeader, user]);

  const filteredAllowedDepartments = useMemo(() => {
    const q = deptSearchQuery.trim().toLowerCase();
    if (!q) return allowedDepartments;
    return allowedDepartments.filter((d) => {
      const name = (d.name || '').toLowerCase();
      const branch = (d.branch?.name || '').toLowerCase();
      return name.includes(q) || branch.includes(q);
    });
  }, [allowedDepartments, deptSearchQuery]);

  const departmentOptions: SelectOption[] = useMemo(() => {
    const opts: SelectOption[] = [];
    if (canPostCompanyWide) {
      opts.push({ id: '__ALL__', value: '__ALL__', label: 'Toàn công ty (Tất cả phòng ban)' });
    } else if (isRegionAdmin) {
      opts.push({
        id: '__REGION_ALL__',
        value: '__REGION_ALL__',
        label: 'Toàn miền (Tất cả phòng ban trong miền)',
      });
    }
    if (allowedDepartments.length >= 2) {
      opts.push({
        id: '__MULTI_DEPTS__',
        value: '__MULTI_DEPTS__',
        label: 'Chọn nhiều phòng ban',
      });
    }
    opts.push({
      id: '__USERS__',
      value: '__USERS__',
      label: 'Cá nhân / Nhóm người cụ thể',
    });

    allowedDepartments.forEach((d) => {
      const branchName = d.branch?.name ? ` (${d.branch.name})` : '';
      opts.push({ id: d.id, value: d.id, label: `${d.name}${branchName}` });
    });
    return opts;
  }, [allowedDepartments, canPostCompanyWide, isRegionAdmin]);

  React.useEffect(() => {
    if (!selectedDeptId) {
      if (canPostCompanyWide) {
        setSelectedDeptId(currentDepartmentId || '__ALL__');
      } else if (isRegionAdmin) {
        setSelectedDeptId(currentDepartmentId || '__REGION_ALL__');
      } else if (departmentOptions.length === 1 && departmentOptions[0]) {
        setSelectedDeptId(departmentOptions[0].value || null);
      }
    }
  }, [departmentOptions, canPostCompanyWide, isRegionAdmin, selectedDeptId, currentDepartmentId]);

  const handlePickFile = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: [
          'application/pdf',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/msword',
          'application/vnd.ms-excel',
          'image/jpeg',
          'image/png',
          'image/webp',
        ],
        copyToCacheDirectory: true,
      });

      if (res.canceled || !res.assets || res.assets.length === 0 || !res.assets[0]) return;
      const file = res.assets[0];
      setSelectedFile(file);
      if (!title.trim()) {
        const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');
        setTitle(cleanName);
      }
    } catch (err: any) {
      showAlert('Lỗi', err.message || 'Không thể chọn tệp');
    }
  };

  const handleReset = () => {
    setSelectedFile(null);
    setTitle('');
    setDescription('');
    setCategory('QUY_DINH');
    setSelectedDeptId(currentDepartmentId || null);
    setSelectedDeptIds([]);
    setDeptSearchQuery('');
    setShowMultiDeptPicker(false);
    setSelectedUserIds([]);
    setUserSearchQuery('');
    setExpandedDeptIds([]);
    setShowRecipientPicker(false);
    setIsUploading(false);
  };

  const employeeMap = useMemo(() => {
    const raw = Array.isArray(employeesQuery.data)
      ? employeesQuery.data
      : employeesQuery.data?.items ?? [];
    const map = new Map<string, any>();
    raw.forEach((e: any) => {
      if (e?.id && e.id !== user?.id) map.set(e.id, e);
    });
    return map;
  }, [employeesQuery.data, user?.id]);

  const groupedEmployeesByDept = useMemo(() => {
    const raw = Array.from(employeeMap.values());
    const depts = deptData?.items || [];
    const q = userSearchQuery.trim().toLowerCase();

    const groups: Array<{
      id: string;
      name: string;
      members: Array<{ id: string; fullName: string; userCode?: string }>;
    }> = depts.map((d) => ({
      id: d.id,
      name: d.branch?.name ? `${d.name} (${d.branch.name})` : d.name,
      members: [],
    }));
    const groupById = new Map(groups.map((g) => [g.id, g]));
    const otherMembers: Array<{ id: string; fullName: string; userCode?: string }> = [];

    raw.forEach((emp: any) => {
      const fullName = emp.profile?.fullName || emp.fullName || emp.userCode || 'Nhân viên';
      const deptIds = new Set<string>();
      if (Array.isArray(emp.departmentLinks)) {
        emp.departmentLinks.forEach((link: any) => {
          const did = link?.departmentId || link?.department?.id;
          if (did) deptIds.add(did);
        });
      }
      if (emp.primaryDepartment?.id) deptIds.add(emp.primaryDepartment.id);
      if (emp.department?.id) deptIds.add(emp.department.id);
      if (emp.departmentId) deptIds.add(emp.departmentId);

      let placed = false;
      deptIds.forEach((did) => {
        const g = groupById.get(did);
        if (g) {
          g.members.push({ id: emp.id, fullName, userCode: emp.userCode });
          placed = true;
        }
      });
      if (!placed) {
        otherMembers.push({ id: emp.id, fullName, userCode: emp.userCode });
      }
    });

    if (otherMembers.length > 0) {
      groups.push({ id: '__OTHER__', name: 'Khác / Chưa phân phòng ban', members: otherMembers });
    }

    return groups
      .map((g) => {
        if (!q) return g;
        const deptMatched = g.name.toLowerCase().includes(q);
        const matchedMembers = deptMatched
          ? g.members
          : g.members.filter(
              (m) =>
                m.fullName.toLowerCase().includes(q) ||
                (m.userCode || '').toLowerCase().includes(q),
            );
        return { ...g, members: matchedMembers };
      })
      .filter((g) => g.members.length > 0);
  }, [employeeMap, deptData?.items, userSearchQuery]);

  const handleSubmit = async () => {
    if (!selectedFile) {
      showAlert('Thiếu tệp', 'Vui lòng chọn tệp tài liệu cần đăng tải.');
      return;
    }
    if (!title.trim()) {
      showAlert('Thiếu tên tài liệu', 'Vui lòng nhập tên tài liệu.');
      return;
    }

    try {
      setIsUploading(true);

      // 1. Upload file lên server
      const uploadRes = await uploadFile({
        uri: selectedFile.uri,
        name: selectedFile.name,
        mimeType: selectedFile.mimeType || 'application/octet-stream',
        purpose: 'EMPLOYEE_DOCUMENT',
      });
      const fileUrl = uploadRes.fileUrl;
      if (!fileUrl) {
        throw new Error('Không nhận được đường dẫn tệp sau khi tải lên.');
      }

      // 2. Tạo bản ghi tài liệu
      const isPostCompanyWide = selectedDeptId === '__ALL__';
      const isPostRegionWide = selectedDeptId === '__REGION_ALL__';
      const isPostMultiDepts = selectedDeptId === '__MULTI_DEPTS__';
      const isPostPersonalUsers = selectedDeptId === '__USERS__';

      if (isPostMultiDepts) {
        if (selectedDeptIds.length === 0) {
          throw new Error('Vui lòng chọn ít nhất 1 phòng ban áp dụng.');
        }
        await Promise.all(
          selectedDeptIds.map((deptId) =>
            createMutation.mutateAsync({
              title: title.trim(),
              description: description.trim() || undefined,
              fileUrl,
              fileName: selectedFile.name,
              fileSize: selectedFile.size || 0,
              mimeType: selectedFile.mimeType || 'application/octet-stream',
              category,
              departmentId: deptId,
            })
          )
        );
      } else if (isPostPersonalUsers) {
        if (selectedUserIds.length === 0) {
          throw new Error('Vui lòng chọn ít nhất 1 nhân viên nhận tài liệu.');
        }
        await createMutation.mutateAsync({
          title: title.trim(),
          description: description.trim() || undefined,
          fileUrl,
          fileName: selectedFile.name,
          fileSize: selectedFile.size || 0,
          mimeType: selectedFile.mimeType || 'application/octet-stream',
          category,
          targetScope: 'USERS',
          targetUserIds: selectedUserIds,
        });
      } else if (isPostCompanyWide) {
        await createMutation.mutateAsync({
          title: title.trim(),
          description: description.trim() || undefined,
          fileUrl,
          fileName: selectedFile.name,
          fileSize: selectedFile.size || 0,
          mimeType: selectedFile.mimeType || 'application/octet-stream',
          category,
          targetScope: 'COMPANY',
        });
      } else if (isPostRegionWide) {
        const regionIds =
          user?.scopes
            ?.filter((s: any) => s.role === 'ADMIN' && s.scopeType === 'REGION' && s.scopeId)
            .map((s: any) => s.scopeId) || [];
        const regionDepts = (deptData?.items || []).filter(
          (d) => d.branch?.region?.id && regionIds.includes(d.branch.region.id)
        );
        if (regionDepts.length === 0) {
          throw new Error('Không tìm thấy phòng ban nào thuộc miền của bạn.');
        }
        await Promise.all(
          regionDepts.map((d) =>
            createMutation.mutateAsync({
              title: title.trim(),
              description: description.trim() || undefined,
              fileUrl,
              fileName: selectedFile.name,
              fileSize: selectedFile.size || 0,
              mimeType: selectedFile.mimeType || 'application/octet-stream',
              category,
              departmentId: d.id,
            })
          )
        );
      } else {
        if (!selectedDeptId) {
          throw new Error('Vui lòng chọn phòng ban áp dụng.');
        }
        await createMutation.mutateAsync({
          title: title.trim(),
          description: description.trim() || undefined,
          fileUrl,
          fileName: selectedFile.name,
          fileSize: selectedFile.size || 0,
          mimeType: selectedFile.mimeType || 'application/octet-stream',
          category,
          departmentId: selectedDeptId,
        });
      }

      showAlert('Thành công', 'Đã tải lên và lưu tài liệu thành công!');
      handleReset();
      onSuccess();
      onClose();
    } catch (err: any) {
      showAlert('Lỗi', err.message || 'Không thể đăng tải tài liệu');
    } finally {
      setIsUploading(false);
    }
  };

  const selectedCategoryLabel =
    CATEGORIES.find((c) => c.value === category)?.label || 'Quy định & Nội quy';
  const selectedDeptLabel =
    departmentOptions.find((d) => d.value === selectedDeptId)?.label ||
    'Toàn công ty (Tất cả phòng ban)';

  const fileBadge = selectedFile ? getFileBadgeInfo(selectedFile.name, selectedFile.mimeType) : null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <View style={[styles.container, (showRecipientPicker || showMultiDeptPicker) && { height: '88%' }]}>
          {/* Drag handle */}
          <View style={styles.dragHandle} />

          {showMultiDeptPicker ? (
            <View style={{ flex: 1 }}>
              {/* 3-Column Picker Header */}
              <View style={styles.pickerHeaderRow}>
                <Pressable
                  onPress={() => setShowMultiDeptPicker(false)}
                  style={styles.pickerHeaderSideBtn}
                  hitSlop={8}
                >
                  <Ionicons name="chevron-back" size={18} color="#475569" />
                  <Text style={styles.pickerBackText}>Quay lại</Text>
                </Pressable>
                <Text style={styles.pickerHeaderTitle}>Chọn phòng ban</Text>
                <Pressable
                  onPress={() => setShowMultiDeptPicker(false)}
                  style={[styles.pickerHeaderSideBtn, { justifyContent: 'flex-end' }]}
                  hitSlop={8}
                >
                  <Text style={styles.pickerDoneText}>Xong ({selectedDeptIds.length})</Text>
                </Pressable>
              </View>

              {/* Rounded Search Pill */}
              <View style={styles.pickerSearchWrap}>
                <Ionicons name="search" size={18} color="#94A3B8" />
                <TextInput
                  style={styles.pickerSearchInput}
                  value={deptSearchQuery}
                  onChangeText={setDeptSearchQuery}
                  placeholder="Tìm tên phòng ban hoặc chi nhánh..."
                  placeholderTextColor="#94A3B8"
                />
                {deptSearchQuery.length > 0 && (
                  <Pressable onPress={() => setDeptSearchQuery('')} hitSlop={8}>
                    <Ionicons name="close-circle" size={18} color="#94A3B8" />
                  </Pressable>
                )}
              </View>

              {/* Selected Dept Chips Strip */}
              {selectedDeptIds.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ flexGrow: 0, marginBottom: 10 }}
                  contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
                >
                  <Pressable
                    onPress={() => setSelectedDeptIds([])}
                    style={styles.clearAllChip}
                  >
                    <Ionicons name="trash-outline" size={13} color="#DC2626" />
                    <Text style={styles.clearAllChipText}>Xóa hết</Text>
                  </Pressable>
                  {selectedDeptIds.map((did) => {
                    const dept = allowedDepartments.find((d) => d.id === did);
                    const label = dept ? dept.name : 'Phòng ban';
                    return (
                      <Pressable
                        key={did}
                        onPress={() =>
                          setSelectedDeptIds((prev) => prev.filter((id) => id !== did))
                        }
                        style={styles.selectedChip}
                      >
                        <Text style={styles.selectedChipText}>{label}</Text>
                        <Ionicons name="close-circle" size={15} color="#0284C7" />
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              {/* Department List */}
              <ScrollView
                style={{ flex: 1 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {filteredAllowedDepartments.map((dept) => {
                  const isSelected = selectedDeptIds.includes(dept.id);
                  return (
                    <Pressable
                      key={dept.id}
                      style={[
                        styles.memberPickerRow,
                        { borderRadius: 12, marginBottom: 8, borderWidth: 1, borderColor: isSelected ? '#93C5FD' : '#E2E8F0' },
                        isSelected && styles.memberPickerRowSelected,
                      ]}
                      onPress={() =>
                        setSelectedDeptIds((prev) =>
                          isSelected ? prev.filter((id) => id !== dept.id) : [...prev, dept.id],
                        )
                      }
                    >
                      <View
                        style={[
                          styles.memberInitialsCircle,
                          isSelected && styles.memberInitialsCircleSelected,
                        ]}
                      >
                        <Ionicons
                          name="business-outline"
                          size={16}
                          color={isSelected ? '#1D4ED8' : '#475569'}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.memberPickerName,
                            isSelected && { fontWeight: '700', color: '#0F172A' },
                          ]}
                          numberOfLines={1}
                        >
                          {dept.name}
                        </Text>
                        {dept.branch?.name ? (
                          <Text style={{ fontSize: 12, color: '#64748B', marginTop: 1 }}>
                            {dept.branch.name}
                          </Text>
                        ) : null}
                      </View>
                      <View
                        style={[
                          styles.memberRadioCircle,
                          isSelected && styles.memberRadioCircleSelected,
                        ]}
                      >
                        {isSelected && <Ionicons name="checkmark" size={14} color="#FFFFFF" />}
                      </View>
                    </Pressable>
                  );
                })}
                {filteredAllowedDepartments.length === 0 && (
                  <View style={{ paddingVertical: 36, alignItems: 'center' }}>
                    <Ionicons name="business-outline" size={34} color="#CBD5E1" />
                    <Text style={{ marginTop: 8, fontSize: 13.5, color: '#64748B' }}>
                      Không tìm thấy phòng ban phù hợp.
                    </Text>
                  </View>
                )}
              </ScrollView>
            </View>
          ) : showRecipientPicker ? (
            <View style={{ flex: 1 }}>
              {/* 3-Column Picker Header */}
              <View style={styles.pickerHeaderRow}>
                <Pressable
                  onPress={() => setShowRecipientPicker(false)}
                  style={styles.pickerHeaderSideBtn}
                  hitSlop={8}
                >
                  <Ionicons name="chevron-back" size={18} color="#475569" />
                  <Text style={styles.pickerBackText}>Quay lại</Text>
                </Pressable>
                <Text style={styles.pickerHeaderTitle}>Chọn người nhận</Text>
                <Pressable
                  onPress={() => setShowRecipientPicker(false)}
                  style={[styles.pickerHeaderSideBtn, { justifyContent: 'flex-end' }]}
                  hitSlop={8}
                >
                  <Text style={styles.pickerDoneText}>Xong ({selectedUserIds.length})</Text>
                </Pressable>
              </View>

              {/* Rounded Search Pill */}
              <View style={styles.pickerSearchWrap}>
                <Ionicons name="search" size={18} color="#94A3B8" />
                <TextInput
                  style={styles.pickerSearchInput}
                  value={userSearchQuery}
                  onChangeText={setUserSearchQuery}
                  placeholder="Tìm nhân viên hoặc phòng ban..."
                  placeholderTextColor="#94A3B8"
                />
                {userSearchQuery.length > 0 && (
                  <Pressable onPress={() => setUserSearchQuery('')} hitSlop={8}>
                    <Ionicons name="close-circle" size={18} color="#94A3B8" />
                  </Pressable>
                )}
              </View>

              {/* Selected Chips Strip */}
              {selectedUserIds.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ flexGrow: 0, marginBottom: 10 }}
                  contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
                >
                  <Pressable
                    onPress={() => setSelectedUserIds([])}
                    style={styles.clearAllChip}
                  >
                    <Ionicons name="trash-outline" size={13} color="#DC2626" />
                    <Text style={styles.clearAllChipText}>Xóa hết</Text>
                  </Pressable>
                  {selectedUserIds.map((uid) => {
                    const emp = employeeMap.get(uid);
                    const label =
                      emp?.profile?.fullName || emp?.fullName || emp?.userCode || 'Nhân viên';
                    return (
                      <Pressable
                        key={uid}
                        onPress={() =>
                          setSelectedUserIds((prev) => prev.filter((id) => id !== uid))
                        }
                        style={styles.selectedChip}
                      >
                        <Text style={styles.selectedChipText}>{label}</Text>
                        <Ionicons name="close-circle" size={15} color="#0284C7" />
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              {/* Full-Height Department Accordion List */}
              <ScrollView
                style={{ flex: 1 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {groupedEmployeesByDept.map((group) => {
                  const isSearching = userSearchQuery.trim().length > 0;
                  const isExpanded = isSearching || expandedDeptIds.includes(group.id);
                  const memberIds = group.members.map((m) => m.id);
                  const selectedInDeptCount = memberIds.filter((id) =>
                    selectedUserIds.includes(id),
                  ).length;
                  const allInDeptSelected =
                    memberIds.length > 0 && selectedInDeptCount === memberIds.length;
                  const someInDeptSelected = selectedInDeptCount > 0 && !allInDeptSelected;

                  return (
                    <View key={group.id} style={styles.deptAccordionCard}>
                      <View style={styles.deptAccordionHeader}>
                        <Pressable
                          onPress={() => {
                            setSelectedUserIds((prev) => {
                              if (allInDeptSelected) {
                                return prev.filter((id) => !memberIds.includes(id));
                              }
                              const next = new Set(prev);
                              memberIds.forEach((id) => next.add(id));
                              return Array.from(next);
                            });
                          }}
                          hitSlop={8}
                          style={{ paddingRight: 10 }}
                        >
                          <Ionicons
                            name={
                              allInDeptSelected
                                ? 'checkbox'
                                : someInDeptSelected
                                  ? 'remove-circle-outline'
                                  : 'square-outline'
                            }
                            size={22}
                            color={
                              allInDeptSelected || someInDeptSelected ? '#0084FF' : '#94A3B8'
                            }
                          />
                        </Pressable>

                        <Pressable
                          style={styles.deptAccordionTitleBtn}
                          onPress={() =>
                            setExpandedDeptIds((prev) =>
                              prev.includes(group.id)
                                ? prev.filter((id) => id !== group.id)
                                : [...prev, group.id],
                            )
                          }
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={styles.deptAccordionName} numberOfLines={1}>
                              {group.name}
                            </Text>
                            <Text style={styles.deptAccordionSub}>
                              {selectedInDeptCount > 0
                                ? `Đã chọn ${selectedInDeptCount}/${group.members.length} nhân sự`
                                : `${group.members.length} nhân sự`}
                            </Text>
                          </View>
                          <Ionicons
                            name={isExpanded ? 'chevron-up' : 'chevron-down'}
                            size={18}
                            color="#64748B"
                          />
                        </Pressable>
                      </View>

                      {isExpanded &&
                        group.members.map((emp) => {
                          const isSelected = selectedUserIds.includes(emp.id);
                          const initials = emp.fullName
                            .trim()
                            .split(/\s+/)
                            .slice(-2)
                            .map((w) => w[0]?.toUpperCase() || '')
                            .join('');
                          return (
                            <Pressable
                              key={`${group.id}-${emp.id}`}
                              style={[
                                styles.memberPickerRow,
                                isSelected && styles.memberPickerRowSelected,
                              ]}
                              onPress={() =>
                                setSelectedUserIds((prev) =>
                                  isSelected
                                    ? prev.filter((id) => id !== emp.id)
                                    : [...prev, emp.id],
                                )
                              }
                            >
                              <View
                                style={[
                                  styles.memberInitialsCircle,
                                  isSelected && styles.memberInitialsCircleSelected,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.memberInitialsText,
                                    isSelected && styles.memberInitialsTextSelected,
                                  ]}
                                >
                                  {initials || 'NV'}
                                </Text>
                              </View>
                              <Text
                                style={[
                                  styles.memberPickerName,
                                  isSelected && { fontWeight: '600', color: '#0F172A' },
                                ]}
                                numberOfLines={1}
                              >
                                {emp.fullName}
                              </Text>
                              <View
                                style={[
                                  styles.memberRadioCircle,
                                  isSelected && styles.memberRadioCircleSelected,
                                ]}
                              >
                                {isSelected && (
                                  <Ionicons name="checkmark" size={14} color="#FFFFFF" />
                                )}
                              </View>
                            </Pressable>
                          );
                        })}
                    </View>
                  );
                })}

                {groupedEmployeesByDept.length === 0 && (
                  <View style={{ paddingVertical: 36, alignItems: 'center' }}>
                    <Ionicons name="people-outline" size={34} color="#CBD5E1" />
                    <Text style={{ marginTop: 8, fontSize: 13.5, color: '#64748B' }}>
                      Không tìm thấy phòng ban hoặc nhân viên phù hợp.
                    </Text>
                  </View>
                )}
              </ScrollView>
            </View>
          ) : (
            <>
              {/* Modal Header */}
              <View style={styles.headerRow}>
                <View style={styles.headerLeftGroup}>
                  <View style={styles.headerIconBox}>
                    <MaterialCommunityIcons name="cloud-upload-outline" size={20} color="#102739" />
                  </View>
                  <Text style={styles.headerTitle}>Tải lên tài liệu</Text>
                </View>
                <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
                  <Ionicons name="close" size={22} color="#64748B" />
                </Pressable>
              </View>

              <ScrollView style={styles.scrollBody} showsVerticalScrollIndicator={false}>
            {/* Upload Zone Card */}
            <Pressable
              style={[
                styles.uploadZoneCard,
                selectedFile && styles.uploadZoneCardFilled,
              ]}
              onPress={handlePickFile}
            >
              {selectedFile && fileBadge ? (
                <View style={styles.selectedFileBox}>
                  <View style={[styles.fileBadgeSquare, { backgroundColor: fileBadge.bgColor }]}>
                    <Text style={[styles.fileBadgeSquareText, { color: fileBadge.textColor }]}>
                      {fileBadge.label}
                    </Text>
                  </View>
                  <View style={styles.selectedFileInfo}>
                    <Text style={styles.selectedFileName} numberOfLines={1}>
                      {selectedFile.name}
                    </Text>
                    <Text style={styles.selectedFileSize}>
                      {formatFileSize(selectedFile.size)} · Chạm để đổi tệp
                    </Text>
                  </View>
                  <Pressable
                    onPress={(e) => {
                      e.stopPropagation?.();
                      setSelectedFile(null);
                    }}
                    hitSlop={8}
                    style={styles.removeFileBtn}
                  >
                    <Ionicons name="close-circle" size={20} color="#94A3B8" />
                  </Pressable>
                </View>
              ) : (
                <View style={styles.emptyUploadBox}>
                  <MaterialCommunityIcons name="cloud-upload-outline" size={38} color="#102739" />
                  <Text style={styles.uploadZoneTitle}>Chạm để chọn tệp</Text>
                  <Text style={styles.uploadZoneSubtitle}>PDF, Word, Excel, hình ảnh</Text>
                  <Text style={styles.uploadZoneSubtitle}>Tối đa 10 MB</Text>
                </View>
              )}
            </Pressable>

            {/* Field: Tên tài liệu * */}
            <View style={styles.formField}>
              <Text style={styles.fieldLabel}>
                Tên tài liệu <Text style={styles.requiredAsterisk}>*</Text>
              </Text>
              <TextInput
                style={styles.textInput}
                value={title}
                onChangeText={setTitle}
                placeholder="VD: Nội quy văn phòng 2026"
                placeholderTextColor="#94A3B8"
              />
            </View>

            {/* Field: Danh mục tài liệu */}
            <View style={styles.formField}>
              <Text style={styles.fieldLabel}>Danh mục tài liệu</Text>
              <Pressable style={styles.selectCard} onPress={() => setShowCategoryModal(true)}>
                <Text style={styles.selectCardText}>{selectedCategoryLabel}</Text>
                <Ionicons name="chevron-down" size={18} color="#64748B" />
              </Pressable>
            </View>

            {/* Field: Phạm vi áp dụng */}
            <View style={styles.formField}>
              <Text style={styles.fieldLabel}>Phạm vi áp dụng</Text>
              <Pressable style={styles.selectCard} onPress={() => setShowDeptModal(true)}>
                <Text style={styles.selectCardText} numberOfLines={1}>
                  {selectedDeptLabel}
                </Text>
                <Ionicons name="chevron-down" size={18} color="#64748B" />
              </Pressable>
            </View>

            {/* Field: Chọn nhiều phòng ban */}
            {selectedDeptId === '__MULTI_DEPTS__' && (
              <View style={styles.formField}>
                <Text style={styles.fieldLabel}>
                  Phòng ban nhận tài liệu <Text style={styles.requiredAsterisk}>*</Text>
                </Text>
                <Pressable
                  style={styles.recipientTriggerCard}
                  onPress={() => setShowMultiDeptPicker(true)}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                    <View style={styles.recipientTriggerIcon}>
                      <Ionicons name="business-outline" size={18} color="#0084FF" />
                    </View>
                    <Text
                      style={
                        selectedDeptIds.length > 0
                          ? styles.recipientTriggerText
                          : styles.recipientTriggerPlaceholder
                      }
                      numberOfLines={1}
                    >
                      {selectedDeptIds.length > 0
                        ? `Đã chọn ${selectedDeptIds.length} phòng ban`
                        : 'Chọn các phòng ban áp dụng...'}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
                </Pressable>

                {selectedDeptIds.length > 0 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 6, paddingTop: 8 }}
                  >
                    {selectedDeptIds.map((did) => {
                      const dept = allowedDepartments.find((d) => d.id === did);
                      const label = dept ? dept.name : 'Phòng ban';
                      return (
                        <Pressable
                          key={did}
                          onPress={() =>
                            setSelectedDeptIds((prev) => prev.filter((id) => id !== did))
                          }
                          style={styles.selectedChip}
                        >
                          <Text style={styles.selectedChipText}>{label}</Text>
                          <Ionicons name="close-circle" size={14} color="#0284C7" />
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                )}
              </View>
            )}

            {/* Field: Chọn cá nhân / nhóm người nhận */}
            {selectedDeptId === '__USERS__' && (
              <View style={styles.formField}>
                <Text style={styles.fieldLabel}>
                  Người nhận tài liệu <Text style={styles.requiredAsterisk}>*</Text>
                </Text>
                <Pressable
                  style={styles.recipientTriggerCard}
                  onPress={() => setShowRecipientPicker(true)}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                    <View style={styles.recipientTriggerIcon}>
                      <Ionicons name="people-outline" size={18} color="#0084FF" />
                    </View>
                    <Text
                      style={
                        selectedUserIds.length > 0
                          ? styles.recipientTriggerText
                          : styles.recipientTriggerPlaceholder
                      }
                      numberOfLines={1}
                    >
                      {selectedUserIds.length > 0
                        ? `Đã chọn ${selectedUserIds.length} nhân sự`
                        : 'Chọn nhân sự nhận tài liệu...'}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
                </Pressable>

                {selectedUserIds.length > 0 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 6, paddingTop: 8 }}
                  >
                    {selectedUserIds.map((uid) => {
                      const emp = employeeMap.get(uid);
                      const label =
                        emp?.profile?.fullName || emp?.fullName || emp?.userCode || 'Nhân viên';
                      return (
                        <Pressable
                          key={uid}
                          onPress={() =>
                            setSelectedUserIds((prev) => prev.filter((id) => id !== uid))
                          }
                          style={styles.selectedChip}
                        >
                          <Text style={styles.selectedChipText}>{label}</Text>
                          <Ionicons name="close-circle" size={14} color="#0284C7" />
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                )}
              </View>
            )}

            {/* Field: Mô tả (không bắt buộc) */}
            <View style={styles.formField}>
              <Text style={styles.fieldLabel}>Mô tả (không bắt buộc)</Text>
              <TextInput
                style={styles.textAreaInput}
                value={description}
                onChangeText={setDescription}
                placeholder="Nhập mô tả ngắn..."
                placeholderTextColor="#94A3B8"
                multiline
                numberOfLines={3}
                textAlignVertical="top"
              />
            </View>

            {/* Footer Buttons Row */}
            <View style={styles.footerRow}>
              <Pressable
                style={styles.cancelBtn}
                onPress={() => {
                  handleReset();
                  onClose();
                }}
                disabled={isUploading}
              >
                <Text style={styles.cancelBtnText}>Hủy bỏ</Text>
              </Pressable>

              <Pressable
                style={[styles.submitBtn, isUploading && styles.submitBtnDisabled]}
                onPress={handleSubmit}
                disabled={isUploading}
              >
                {isUploading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitBtnText}>Lưu & Đăng tải</Text>
                )}
              </Pressable>
            </View>
          </ScrollView>
            </>
          )}

          <SafeAreaView edges={['bottom']} />
        </View>
      </View>

      {/* Select Category Modal */}
      <SelectModal
        visible={showCategoryModal}
        title="Chọn danh mục tài liệu"
        options={CATEGORIES}
        selectedValue={category}
        onSelect={(opt: any) => {
          const val = typeof opt === 'string' ? opt : opt.value;
          setCategory(val);
          setShowCategoryModal(false);
        }}
        onClose={() => setShowCategoryModal(false)}
      />

      {/* Select Dept Modal */}
      <SelectModal
        visible={showDeptModal}
        title="Chọn phạm vi áp dụng"
        options={departmentOptions}
        selectedValue={selectedDeptId || ''}
        onSelect={(opt: any) => {
          const val = typeof opt === 'string' ? opt : opt.value;
          setSelectedDeptId(val || null);
          setShowDeptModal(false);
        }}
        onClose={() => setShowDeptModal(false)}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  container: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    maxHeight: '92%',
  },
  dragHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  headerLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#E7F0F7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  closeBtn: {
    padding: 4,
  },
  scrollBody: {
    marginBottom: 8,
  },

  /* Upload Dropzone Card */
  uploadZoneCard: {
    borderWidth: 1.5,
    borderColor: '#94B5CB',
    borderStyle: 'dashed',
    borderRadius: 14,
    backgroundColor: '#F0FDF4',
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  uploadZoneCardFilled: {
    paddingVertical: 14,
    borderStyle: 'solid',
    borderColor: '#86EFAC',
  },
  emptyUploadBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadZoneTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 8,
    marginBottom: 2,
  },
  uploadZoneSubtitle: {
    fontSize: 12,
    color: '#64748B',
  },
  selectedFileBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
  },
  fileBadgeSquare: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileBadgeSquareText: {
    fontSize: 13,
    fontWeight: '800',
  },
  selectedFileInfo: {
    flex: 1,
  },
  selectedFileName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  selectedFileSize: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  removeFileBtn: {
    padding: 4,
  },

  /* Form Fields */
  formField: {
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  requiredAsterisk: {
    color: '#EF4444',
  },
  textInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 46,
    fontSize: 14,
    color: '#0F172A',
  },
  textAreaInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
    minHeight: 70,
    fontSize: 14,
    color: '#0F172A',
  },
  selectCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 46,
  },
  selectCardText: {
    fontSize: 14,
    color: '#0F172A',
    flex: 1,
  },

  /* Footer Row */
  footerRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 6,
    marginBottom: 12,
  },
  cancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
  },
  submitBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#102739',
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnDisabled: {
    opacity: 0.7,
  },
  submitBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  recipientTriggerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  recipientTriggerIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recipientTriggerText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  recipientTriggerPlaceholder: {
    fontSize: 14,
    color: '#94A3B8',
  },
  pickerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginBottom: 12,
  },
  pickerHeaderSideBtn: {
    minWidth: 78,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  pickerBackText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#475569',
  },
  pickerHeaderTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  pickerDoneText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0084FF',
  },
  pickerSearchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F1F5F9',
    borderRadius: 999,
    paddingHorizontal: 14,
    height: 42,
    marginBottom: 10,
  },
  pickerSearchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    paddingVertical: 0,
  },
  clearAllChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  clearAllChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#DC2626',
  },
  selectedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  selectedChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#0369A1',
  },
  deptAccordionCard: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    marginBottom: 10,
    overflow: 'hidden',
  },
  deptAccordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 11,
    backgroundColor: '#FFFFFF',
  },
  deptAccordionTitleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  deptAccordionName: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  deptAccordionSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  memberPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#F8FAFC',
  },
  memberPickerRowSelected: {
    backgroundColor: '#EFF6FF',
  },
  memberInitialsCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberInitialsCircleSelected: {
    backgroundColor: '#DBEAFE',
  },
  memberInitialsText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  memberInitialsTextSelected: {
    color: '#1D4ED8',
  },
  memberPickerName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
    color: '#1E293B',
  },
  memberRadioCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberRadioCircleSelected: {
    borderColor: '#0084FF',
    backgroundColor: '#0084FF',
  },
});
