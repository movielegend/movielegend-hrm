import React, { useState, useMemo, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  Pressable,
  TextInput,
  RefreshControl,
  ActivityIndicator,
  Modal,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams, usePathname } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { useEmployees, useEmployeeReport, useDeleteEmployee, useUpdateAnyEmployee } from '../../hooks/useEmployees';
import { useAssignLeader, useRevokeLeader } from '../../hooks/useLeaderAssignment';
import { useAssignAccountant, useRevokeAccountant } from '../../hooks/useAccountantAssignment';
import { type AccountantRoleType } from '../../api/accountant-assignments.api';
import { useDepartments } from '../../hooks/useDepartments';
import { useAuth } from '../../providers/AuthProvider';
import { ConfirmModal } from '../../components/ConfirmModal';
import { SelectModal, SelectOption } from '../../components/SelectModal';
import { EmptyState } from '../../components/EmptyState';
import { LoadingState } from '../../components/LoadingState';
import { LEVEL_COLORS } from '../../components/common/LevelNameBadge';

function UserInitialAvatar({ name, size = 48 }: { name: string; size?: number }) {
  const initials = useMemo(() => {
    if (!name) return 'NV';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'NV';
    if (parts.length === 1) return (parts[0] || '').slice(0, 2).toUpperCase();
    const first = parts[0]?.[0] || '';
    const last = parts[parts.length - 1]?.[0] || '';
    return (first + last).toUpperCase() || 'NV';
  }, [name]);

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: '#E0F2FE',
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <Text style={{ color: '#0F172A', fontSize: 16, fontWeight: '800' }}>{initials}</Text>
    </View>
  );
}

export function EmployeeListScreen({ scope }: { scope: 'admin' | 'leader' }) {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { departmentId, branchId } = useLocalSearchParams<{ departmentId?: string; branchId?: string }>();

  const isHrPath = pathname?.startsWith('/hr');
  const isAccountantReadOnly = useMemo(() => {
    const rawRoles = user?.roles || [];
    const roleList = Array.isArray(rawRoles) ? rawRoles : [rawRoles];
    const roles = roleList.map((r: any) => (typeof r === 'string' ? r : r?.code || r?.name || r?.role?.code || '').toUpperCase());
    const isAdmin = roles.includes('ADMIN') || roles.includes('SUPER_ADMIN');
    const isHr = roles.includes('HR') || roles.includes('HUMAN_RESOURCE');
    const isAcct =
      roles.includes('ACCOUNTANT') ||
      Boolean((user as any)?.position?.name?.toLowerCase().includes('kế toán')) ||
      Boolean((user as any)?.department?.name?.toLowerCase().includes('kế toán'));
    return isAcct && !isAdmin && !isHr;
  }, [user]);

  const basePath = scope === 'leader' ? '/leader' : (isHrPath || isAccountantReadOnly ? '/hr' : '/admin');

  // Filter state
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>('ALL');
  const [selectedDeptId, setSelectedDeptId] = useState<string>(departmentId || 'ALL');
  const [deptModalVisible, setDeptModalVisible] = useState(false);

  const departmentsQuery = useDepartments({ limit: 100 });
  const departments = departmentsQuery.data?.items || [];

  const filters = useMemo(() => {
    return {
      page: 1,
      limit: 100,
      search: search.trim() || undefined,
      departmentId: selectedDeptId !== 'ALL' ? selectedDeptId : undefined,
      accountStatus: statusFilter === 'ALL' ? undefined : (statusFilter as any),
    };
  }, [search, selectedDeptId, statusFilter]);

  const adminUsers = useEmployees(filters);
  const deleteEmployee = useDeleteEmployee();
  const updateEmployeeAny = useUpdateAnyEmployee();
  const assignLeader = useAssignLeader();
  const revokeLeader = useRevokeLeader();
  const assignAccountant = useAssignAccountant();
  const revokeAccountant = useRevokeAccountant();

  const [selectedEmployeeMenu, setSelectedEmployeeMenu] = useState<any | null>(null);

  // Accountant Assignment Modal State
  const [accountantModalVisible, setAccountantModalVisible] = useState(false);
  const [selectedAccountantRole, setSelectedAccountantRole] = useState<AccountantRoleType>('ACCOUNTANT_GENERAL');
  const [accountantTargetEmployee, setAccountantTargetEmployee] = useState<any | null>(null);

  const [confirmAction, setConfirmAction] = useState<{
    type: 'lock' | 'unlock' | 'delete' | 'appoint' | 'revoke' | 'revoke_accountant' | 'error_inactive' | 'error_chief_accountant';
    employeeId?: string;
    employeeName?: string;
    departmentId?: string;
    leaderRoleId?: string;
    isHrDept?: boolean;
  } | null>(null);

  const currentUserRoles = useMemo(() => {
    const r = user?.roles || [];
    const raw = Array.isArray(r) ? r : [r];
    return raw.map((item: any) => (typeof item === 'string' ? item : item?.code || item?.role?.code || item?.name || '').toUpperCase());
  }, [user?.roles]);

  const isCurrentUserAdmin = useMemo(() => {
    return currentUserRoles.includes('ADMIN') || currentUserRoles.includes('SUPER_ADMIN') || currentUserRoles.includes('SUPERADMIN') || currentUserRoles.includes('SYSTEM_ADMIN');
  }, [currentUserRoles]);

  const isCurrentUserHR = useMemo(() => {
    return currentUserRoles.includes('HR') || currentUserRoles.includes('HUMAN_RESOURCE');
  }, [currentUserRoles]);

  const isCurrentUserManager = isCurrentUserAdmin || isCurrentUserHR;

  const employees = adminUsers.data?.items || [];

  const deptOptions: SelectOption[] = useMemo(() => {
    return [
      { id: 'ALL', label: 'Tất cả phòng ban' },
      ...departments.map(d => ({ id: d.id, label: d.name })),
    ];
  }, [departments]);

  const selectedDeptLabel = useMemo(() => {
    if (selectedDeptId === 'ALL') return 'Tất cả phòng ban';
    return departments.find(d => d.id === selectedDeptId)?.name || 'Tất cả phòng ban';
  }, [selectedDeptId, departments]);

  const handleActionMenu = (emp: any) => {
    if (isAccountantReadOnly) return;
    setSelectedEmployeeMenu(emp);
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      {/* Screen Header: Back button + Title + Subtitle + "+ Thêm" button */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 16) + 4 }]}>
        <Pressable
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace(basePath === '/hr' ? '/hr/(tabs)' : basePath === '/leader' ? '/leader/(tabs)' : '/admin/(tabs)');
            }
          }}
          style={styles.headerBackBtn}
          hitSlop={8}
        >
          <Ionicons name="chevron-back" size={24} color="#FFFFFF" />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Nhân viên</Text>
          <Text style={styles.subtitle}>{isAccountantReadOnly ? 'Danh sách hồ sơ nhân sự' : 'Quản lý hồ sơ đội ngũ'}</Text>
        </View>

        {scope === 'admin' && !isAccountantReadOnly && (
          <Pressable
            onPress={() => router.push(departmentId ? `${basePath}/employees/create?departmentId=${departmentId}` : `${basePath}/employees/create`)}
            style={styles.addBtn}
            android_ripple={{ color: 'rgba(255,255,255,0.1)' }}
          >
            <Ionicons name="add" size={18} color="#FFFFFF" />
            <Text style={styles.addBtnText}>Thêm</Text>
          </Pressable>
        )}
      </View>

      {/* Curved Sheet Body */}
      <View style={styles.curvedSheet}>
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(insets.bottom, 24) + 24 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={adminUsers.isRefetching} onRefresh={() => void adminUsers.refetch()} />}
        >
          {/* Search Input Row with Filter Icon */}
          <View style={styles.searchRow}>
            <View style={styles.searchBar}>
              <Ionicons name="search" size={18} color="#94A3B8" style={{ marginRight: 8 }} />
              <TextInput
                placeholder="Tìm tên hoặc mã nhân viên"
                placeholderTextColor="#94A3B8"
                value={search}
                onChangeText={setSearch}
                style={styles.searchInput}
                clearButtonMode="while-editing"
              />
            </View>
            <Pressable style={styles.filterBtn} onPress={() => setDeptModalVisible(true)}>
              <Ionicons name="options-outline" size={20} color="#0F172A" />
            </Pressable>
          </View>

          {/* Status Segmented Buttons: [ Tất cả ] [ Hoạt động ] [ Tạm khóa ] */}
          <View style={styles.statusSegmentRow}>
            <Pressable
              onPress={() => setStatusFilter('ALL')}
              style={[styles.statusSegmentBtn, statusFilter === 'ALL' && styles.statusSegmentBtnActive]}
            >
              <Text style={[styles.statusSegmentText, statusFilter === 'ALL' && styles.statusSegmentTextActive]}>
                Tất cả
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setStatusFilter('ACTIVE')}
              style={[styles.statusSegmentBtn, statusFilter === 'ACTIVE' && styles.statusSegmentBtnActive]}
            >
              <Text style={[styles.statusSegmentText, statusFilter === 'ACTIVE' && styles.statusSegmentTextActive]}>
                Hoạt động
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setStatusFilter('SUSPENDED')}
              style={[styles.statusSegmentBtn, statusFilter === 'SUSPENDED' && styles.statusSegmentBtnActive]}
            >
              <Text style={[styles.statusSegmentText, statusFilter === 'SUSPENDED' && styles.statusSegmentTextActive]}>
                Tạm khóa
              </Text>
            </Pressable>
          </View>

          {/* Department Filter Dropdown Pill */}
          <Pressable style={styles.deptFilterPill} onPress={() => setDeptModalVisible(true)}>
            <Text style={styles.deptFilterText}>{selectedDeptLabel}</Text>
            <Ionicons name="chevron-down" size={18} color="#64748B" />
          </Pressable>

          {/* Employee Cards List */}
          {adminUsers.isLoading ? (
            <View style={{ paddingVertical: 40, alignItems: 'center' }}>
              <ActivityIndicator color="#102739" size="small" />
              <Text style={{ marginTop: 8, fontSize: 13, color: '#64748B' }}>Đang tải danh sách nhân viên...</Text>
            </View>
          ) : adminUsers.isError ? (
            <View style={{ paddingVertical: 40, alignItems: 'center', paddingHorizontal: 20 }}>
              <Ionicons name="alert-circle-outline" size={36} color="#DC2626" />
              <Text style={{ marginTop: 10, fontSize: 15, fontWeight: '700', color: '#0F172A' }}>
                Không thể tải danh sách nhân viên
              </Text>
              <Text style={{ marginTop: 4, fontSize: 13, color: '#64748B', textAlign: 'center' }}>
                {(adminUsers.error as any)?.response?.data?.message || (adminUsers.error as any)?.message || 'Vui lòng thử lại sau'}
              </Text>
            </View>
          ) : employees.length === 0 ? (
            <EmptyState
              title="Chưa có nhân viên phù hợp"
              message="Không tìm thấy nhân viên nào khớp với bộ lọc."
              icon="account-search-outline"
            />
          ) : (
            <View style={styles.employeeList}>
              {employees.map(employee => {
                const name = employee.profile?.fullName || employee.userCode || 'Chưa đặt tên';
                const userCode = employee.userCode || 'NV00000';
                const deptName =
                  employee.departmentLinks?.map(link => link.department?.name).filter(Boolean).join(', ') ||
                  (employee as any).department?.name ||
                  'Chưa xếp phòng';
                const branchName =
                  employee.departmentLinks?.[0]?.department?.branch?.name ||
                  (employee as any).department?.branch?.name ||
                  'Hà Nội';
                
                const rawRoles = employee.roles || [];
                const roleList = Array.isArray(rawRoles) ? rawRoles : [rawRoles];
                const roleCodes = roleList.map((r: any) => (typeof r === 'string' ? r : r?.code || r?.role?.code || r?.name || '').toUpperCase());

                const deptNameLower = deptName.toLowerCase();
                const isAccDept = deptNameLower.includes('kế toán') || deptNameLower.includes('tài chính') || deptNameLower.includes('accountant') || deptNameLower.includes('accounting') || deptNameLower.includes('kt');
                let displayRole = employee.profile?.position?.name || (employee as any).position?.name;
                if (roleCodes.includes('ADMIN') || roleCodes.includes('SUPER_ADMIN')) displayRole = 'Admin Tổng';
                else if (roleCodes.includes('ACCOUNTANT_LEAD')) displayRole = 'Kế toán trưởng';
                else if (roleCodes.includes('LEADER') || roleCodes.includes('DEPARTMENT_HEAD')) displayRole = isAccDept ? 'Kế toán trưởng' : 'Trưởng phòng (Leader)';
                else if (roleCodes.includes('ACCOUNTANT_PAYROLL')) displayRole = 'Kế toán lương';
                else if (roleCodes.includes('ACCOUNTANT_TAX')) displayRole = 'Kế toán thuế';
                else if (roleCodes.includes('ACCOUNTANT_WAREHOUSE')) displayRole = 'Kế toán kho';
                else if (roleCodes.includes('ACCOUNTANT_GENERAL')) displayRole = 'Kế toán viên';
                else if (isAccDept) displayRole = 'Kế toán viên';
                else if (roleCodes.includes('HR') || roleCodes.includes('HUMAN_RESOURCE')) displayRole = 'Nhân sự HR';
                else if (!displayRole) displayRole = 'Nhân viên';

                const empLevel = (employee as any).currentLevelNumber || (employee.profile as any)?.currentLevelNumber || 1;
                const levelColor = LEVEL_COLORS[empLevel] || '#2563EB';
                const empVaultEnabled = Boolean((employee as any).isRewardVaultEnabled || (employee as any)?.profile?.isRewardVaultEnabled);

                const isActive = employee.accountStatus === 'ACTIVE';

                return (
                  <View key={employee.id} style={styles.card}>
                    {/* Card Top: Avatar + Name/Code/Dept + Status Badge (Clickable) */}
                    <Pressable
                      onPress={() => router.push(`${basePath}/employees/${employee.id}` as any)}
                      style={styles.cardTopRow}
                    >
                      <UserInitialAvatar name={name} size={48} />

                      <View style={{ flex: 1, marginLeft: 12 }}>
                        <Text style={styles.employeeName} numberOfLines={1}>{name}</Text>
                        <Text style={styles.employeeCode}>{userCode}</Text>
                        <Text style={styles.employeeDeptBranch} numberOfLines={1}>
                          {deptName} • {branchName}
                        </Text>
                        <Text style={styles.employeePosition}>
                          Vị trí: {displayRole}
                        </Text>

                        {/* Level & Ví Thưởng Badges */}
                        <View style={styles.employeeMetaTagsRow}>
                          <View style={[styles.levelTagBadge, { backgroundColor: `${levelColor}15` }]}>
                            <Ionicons name="ribbon" size={11} color={levelColor} />
                            <Text style={[styles.levelTagText, { color: levelColor }]}>
                              Lv.{empLevel}
                            </Text>
                          </View>
                          {empVaultEnabled && (
                            <View style={styles.vaultTagBadge}>
                              <Ionicons name="wallet-outline" size={11} color="#059669" />
                              <Text style={styles.vaultTagText}>Ví thưởng</Text>
                            </View>
                          )}
                        </View>
                      </View>

                      <View style={[styles.statusBadge, isActive ? styles.statusBadgeActive : styles.statusBadgeInactive]}>
                        <Text style={[styles.statusBadgeText, isActive ? styles.statusBadgeTextActive : styles.statusBadgeTextInactive]}>
                          {isActive ? 'Hoạt động' : 'Tạm khóa'}
                        </Text>
                      </View>
                    </Pressable>

                    <View style={styles.cardDivider} />

                    {/* Card Bottom: "Xem hồ sơ →" on left + Edit/More icons on right */}
                    <View style={styles.cardBottomRow}>
                      <Pressable
                        onPress={() => router.push(`${basePath}/employees/${employee.id}` as any)}
                        style={styles.viewProfileBtn}
                        hitSlop={6}
                      >
                        <Text style={styles.viewProfileText}>Xem hồ sơ  →</Text>
                      </Pressable>

                      <View style={styles.cardActionsRight}>
                        {scope === 'admin' && !isAccountantReadOnly && (
                          <Pressable
                            onPress={() => router.push({ pathname: `${basePath}/employees/[id]` as any, params: { id: employee.id, edit: '1' } })}
                            style={styles.iconActionBtn}
                            hitSlop={8}
                          >
                            <Ionicons name="pencil-outline" size={18} color="#0F172A" />
                          </Pressable>
                        )}
                        {!isAccountantReadOnly && (
                          <Pressable
                            onPress={() => handleActionMenu(employee)}
                            style={styles.iconActionBtn}
                            hitSlop={8}
                          >
                            <Ionicons name="ellipsis-vertical" size={18} color="#0F172A" />
                          </Pressable>
                        )}
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* Footer info note */}
          <View style={styles.footerNoteRow}>
            <Ionicons name="information-circle-outline" size={16} color="#64748B" />
            <Text style={styles.footerNoteText}>Chạm vào nhân viên để xem hồ sơ</Text>
          </View>
        </ScrollView>
      </View>

      {/* Select Department Modal */}
      <SelectModal
        visible={deptModalVisible}
        title="Chọn phòng ban"
        options={deptOptions}
        selectedValue={selectedDeptId}
        onSelect={opt => setSelectedDeptId(opt.id || 'ALL')}
        onClose={() => setDeptModalVisible(false)}
      />

      {/* Action Sheet Modal for Selected Employee */}
      <Modal
        visible={!!selectedEmployeeMenu}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedEmployeeMenu(null)}
      >
        <Pressable 
          style={styles.actionSheetOverlay} 
          onPress={() => setSelectedEmployeeMenu(null)}
        >
          <View style={styles.actionSheetContent}>
            <View style={styles.actionSheetHeader}>
              <Text style={styles.actionSheetTitle}>
                {selectedEmployeeMenu?.profile?.fullName || selectedEmployeeMenu?.userCode}
              </Text>
              <Text style={styles.actionSheetSubtitle}>Tùy chọn thao tác nhân sự</Text>
            </View>

            {/* Chỉnh sửa thông tin - Chỉ Quản trị viên và HR */}
            {isCurrentUserManager && (
              <Pressable
                style={styles.actionSheetItem}
                onPress={() => {
                  const empId = selectedEmployeeMenu?.id;
                  setSelectedEmployeeMenu(null);
                  if (empId) {
                    router.push({ pathname: `${basePath}/employees/[id]` as any, params: { id: empId, edit: '1' } });
                  }
                }}
              >
                <Ionicons name="pencil-outline" size={20} color="#0F172A" />
                <Text style={styles.actionSheetItemText}>Chỉnh sửa thông tin</Text>
              </Pressable>
            )}

            {/* Bổ nhiệm / Thu hồi Leader - Chỉ Admin */}
            {isCurrentUserAdmin && (() => {
              if (!selectedEmployeeMenu) return null;
              const isLeader = selectedEmployeeMenu.roles?.some((r: any) => (r.role?.code || r.code || r) === 'LEADER');
              const leaderRole = selectedEmployeeMenu.roles?.find((r: any) => (r.role?.code || r.code || r) === 'LEADER');
              const dept = selectedEmployeeMenu.departmentLinks?.find((l: any) => l.isPrimary)?.department ||
                selectedEmployeeMenu.departmentLinks?.[0]?.department ||
                (selectedEmployeeMenu as any).department;
              const targetDeptId = dept?.id || (selectedDeptId !== 'ALL' ? selectedDeptId : undefined);
              const isHrDept = dept?.code === 'HCNS' || dept?.code === 'HR' || dept?.name?.toLowerCase().includes('nhân sự');

              if (isLeader) {
                return (
                  <Pressable
                    style={styles.actionSheetItem}
                    onPress={() => {
                      const emp = selectedEmployeeMenu;
                      setSelectedEmployeeMenu(null);
                      setConfirmAction({
                        type: 'revoke',
                        employeeId: emp.id,
                        employeeName: emp.profile?.fullName || emp.userCode,
                        leaderRoleId: leaderRole?.id,
                      });
                    }}
                  >
                    <Ionicons name="ribbon-outline" size={20} color="#DC2626" />
                    <Text style={[styles.actionSheetItemText, { color: '#DC2626' }]}>Thu hồi chức vụ Leader</Text>
                  </Pressable>
                );
              }

              return (
                <Pressable
                  style={styles.actionSheetItem}
                  onPress={() => {
                    const emp = selectedEmployeeMenu;
                    setSelectedEmployeeMenu(null);
                    if (emp.accountStatus !== 'ACTIVE') {
                      setConfirmAction({ type: 'error_inactive' });
                      return;
                    }
                    setConfirmAction({
                      type: 'appoint',
                      employeeId: emp.id,
                      employeeName: emp.profile?.fullName || emp.userCode,
                      departmentId: targetDeptId,
                      isHrDept,
                    });
                  }}
                >
                  <Ionicons name="ribbon-outline" size={20} color="#166534" />
                  <Text style={[styles.actionSheetItemText, { color: '#166534' }]}>
                    {isHrDept ? 'Bổ nhiệm Trưởng phòng HR' : 'Bổ nhiệm Leader'}
                  </Text>
                </Pressable>
              );
            })()}

            {/* Bổ nhiệm / Thu hồi chức vụ Kế toán */}
            {(() => {
              if (!selectedEmployeeMenu) return null;
              const rawRoles = selectedEmployeeMenu.roles || [];
              const roleList = Array.isArray(rawRoles) ? rawRoles : [rawRoles];
              const roleCodes = roleList.map((r: any) => (typeof r === 'string' ? r : r?.code || r?.name || r?.role?.code || '').toUpperCase());
              const hasAccRole = roleCodes.includes('ACCOUNTANT_LEAD') || roleCodes.includes('ACCOUNTANT_PAYROLL') || roleCodes.includes('ACCOUNTANT_TAX') || roleCodes.includes('ACCOUNTANT_GENERAL') || roleCodes.includes('ACCOUNTANT_WAREHOUSE') || roleCodes.includes('ACCOUNTANT');
              const isAccLead = roleCodes.includes('ACCOUNTANT_LEAD');

              const empDept = selectedEmployeeMenu.departmentLinks?.find((l: any) => l.isPrimary)?.department ||
                selectedEmployeeMenu.departmentLinks?.[0]?.department ||
                (selectedEmployeeMenu as any).department;
              const deptNameLower = (empDept?.name || '').toLowerCase();
              const deptCodeLower = (empDept?.code || '').toLowerCase();
              const isAccDept = deptNameLower.includes('kế toán') ||
                deptNameLower.includes('tài chính') ||
                deptNameLower.includes('accountant') ||
                deptNameLower.includes('accounting') ||
                deptCodeLower === 'kt' ||
                deptCodeLower === 'acc';

              if (!isAccDept && !hasAccRole) return null;

              return (
                <>
                  <Pressable
                    style={styles.actionSheetItem}
                    onPress={() => {
                      const emp = selectedEmployeeMenu;
                      setSelectedEmployeeMenu(null);
                      if (isAccLead && !isCurrentUserAdmin) {
                        setConfirmAction({
                          type: 'error_chief_accountant',
                          employeeName: emp.profile?.fullName || emp.userCode,
                        });
                        return;
                      }
                      let initialRole: AccountantRoleType = 'ACCOUNTANT_GENERAL';
                      if (roleCodes.includes('ACCOUNTANT_LEAD') && isCurrentUserAdmin) initialRole = 'ACCOUNTANT_LEAD';
                      else if (roleCodes.includes('ACCOUNTANT_PAYROLL')) initialRole = 'ACCOUNTANT_PAYROLL';
                      else if (roleCodes.includes('ACCOUNTANT_TAX')) initialRole = 'ACCOUNTANT_TAX';
                      else if (roleCodes.includes('ACCOUNTANT_WAREHOUSE')) initialRole = 'ACCOUNTANT_WAREHOUSE';
                      else initialRole = 'ACCOUNTANT_GENERAL';

                      setSelectedAccountantRole(initialRole);
                      setAccountantTargetEmployee(emp);
                      setAccountantModalVisible(true);
                    }}
                  >
                    <Ionicons name="calculator-outline" size={20} color="#059669" />
                    <Text style={[styles.actionSheetItemText, { color: '#059669' }]}>
                      {hasAccRole ? 'Thay đổi chức vụ Kế toán' : 'Bổ nhiệm chức vụ Kế toán'}
                    </Text>
                  </Pressable>

                  {hasAccRole && (
                    <Pressable
                      style={styles.actionSheetItem}
                      onPress={() => {
                        const emp = selectedEmployeeMenu;
                        setSelectedEmployeeMenu(null);
                        if (isAccLead && !isCurrentUserAdmin) {
                          setConfirmAction({
                            type: 'error_chief_accountant',
                            employeeName: emp.profile?.fullName || emp.userCode,
                          });
                          return;
                        }
                        setConfirmAction({
                          type: 'revoke_accountant',
                          employeeId: emp.id,
                          employeeName: emp.profile?.fullName || emp.userCode,
                        });
                      }}
                    >
                      <Ionicons name="close-circle-outline" size={20} color="#DC2626" />
                      <Text style={[styles.actionSheetItemText, { color: '#DC2626' }]}>
                        Thu hồi chức vụ Kế toán
                      </Text>
                    </Pressable>
                  )}
                </>
              );
            })()}

            {/* Khóa / Mở khóa tài khoản - Chỉ Admin và HR */}
            {isCurrentUserManager && (
              selectedEmployeeMenu?.accountStatus === 'ACTIVE' ? (
                <Pressable
                  style={styles.actionSheetItem}
                  onPress={() => {
                    const emp = selectedEmployeeMenu;
                    setSelectedEmployeeMenu(null);
                    setConfirmAction({
                      type: 'lock',
                      employeeId: emp.id,
                      employeeName: emp.profile?.fullName || emp.userCode,
                    });
                  }}
                >
                  <Ionicons name="lock-closed-outline" size={20} color="#DC2626" />
                  <Text style={[styles.actionSheetItemText, { color: '#DC2626' }]}>Khóa tài khoản</Text>
                </Pressable>
              ) : (
                <Pressable
                  style={styles.actionSheetItem}
                  onPress={() => {
                    const emp = selectedEmployeeMenu;
                    setSelectedEmployeeMenu(null);
                    setConfirmAction({
                      type: 'unlock',
                      employeeId: emp.id,
                      employeeName: emp.profile?.fullName || emp.userCode,
                    });
                  }}
                >
                  <Ionicons name="lock-open-outline" size={20} color="#166534" />
                  <Text style={[styles.actionSheetItemText, { color: '#166534' }]}>Mở khóa tài khoản</Text>
                </Pressable>
              )
            )}

            {/* Cancel Button */}
            <Pressable
              style={styles.actionSheetCancelBtn}
              onPress={() => setSelectedEmployeeMenu(null)}
            >
              <Text style={styles.actionSheetCancelText}>Hủy bỏ</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Modal Bổ nhiệm chức vụ Kế toán */}
      <Modal
        visible={accountantModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAccountantModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.accountantModalContainer}>
            <View style={styles.accountantModalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.accountantModalTitle}>Phân quyền chức vụ Kế toán</Text>
                <Text style={styles.accountantModalSubtitle}>
                  {accountantTargetEmployee?.profile?.fullName || accountantTargetEmployee?.userCode}
                </Text>
              </View>
              <Pressable
                style={styles.modalCloseBtn}
                onPress={() => setAccountantModalVisible(false)}
              >
                <Ionicons name="close" size={20} color="#64748B" />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={{ paddingVertical: 8 }} showsVerticalScrollIndicator={false}>
              {[
                {
                  role: 'ACCOUNTANT_LEAD' as AccountantRoleType,
                  title: 'Kế toán trưởng (Chief Accountant)',
                  badge: 'Admin bổ nhiệm',
                  desc: 'Phụ trách toàn bộ hoạt động tài chính, duyệt bảng lương và báo cáo thuế.',
                  isAdminOnly: true,
                  icon: 'shield-checkmark',
                  color: '#059669',
                  bgColor: '#ECFDF5',
                },
                {
                  role: 'ACCOUNTANT_PAYROLL' as AccountantRoleType,
                  title: 'Kế toán lương (Payroll Accountant)',
                  badge: 'Kế toán lương',
                  desc: 'Quản lý bảng lương nhân sự, tính công, tính thưởng và khấu trừ.',
                  isAdminOnly: false,
                  icon: 'wallet',
                  color: '#D97706',
                  bgColor: '#FFFBEB',
                },
                {
                  role: 'ACCOUNTANT_TAX' as AccountantRoleType,
                  title: 'Kế toán thuế (Tax Accountant)',
                  badge: 'Kế toán thuế',
                  desc: 'Khai báo thuế, xuất hóa đơn chứng từ và báo cáo tài chính định kỳ.',
                  isAdminOnly: false,
                  icon: 'document-text',
                  color: '#2563EB',
                  bgColor: '#EFF6FF',
                },
                {
                  role: 'ACCOUNTANT_GENERAL' as AccountantRoleType,
                  title: 'Kế toán viên (General Accountant)',
                  badge: 'Kế toán tổng hợp',
                  desc: 'Xử lý các nghiệp vụ thu chi, vật tư, văn phòng phẩm và chứng từ nội bộ.',
                  isAdminOnly: false,
                  icon: 'calculator',
                  color: '#0D9488',
                  bgColor: '#F0FDFA',
                },
                {
                  role: 'ACCOUNTANT_WAREHOUSE' as AccountantRoleType,
                  title: 'Kế toán kho (Warehouse Accountant)',
                  badge: 'Kế toán kho',
                  desc: 'Kiểm kê, đối soát nhập xuất tồn kho và quản lý tài sản.',
                  isAdminOnly: false,
                  icon: 'cube',
                  color: '#7C3AED',
                  bgColor: '#F5F3FF',
                },
              ].map((item) => {
                const isDisabled = item.isAdminOnly && !isCurrentUserAdmin;
                const isSelected = selectedAccountantRole === item.role;
                return (
                  <Pressable
                    key={item.role}
                    disabled={isDisabled}
                    onPress={() => setSelectedAccountantRole(item.role)}
                    style={[
                      styles.accountantRoleCard,
                      isSelected && styles.accountantRoleCardSelected,
                      isDisabled && styles.accountantRoleCardDisabled,
                    ]}
                  >
                    <View style={[styles.accountantRoleIconWrap, { backgroundColor: item.bgColor }]}>
                      <Ionicons name={item.icon as any} size={22} color={item.color} />
                    </View>
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={[styles.accountantRoleTitle, isSelected && { color: '#059669' }]}>
                          {item.title}
                        </Text>
                      </View>
                      <Text style={styles.accountantRoleDesc}>{item.desc}</Text>
                      {isDisabled && (
                        <Text style={styles.adminOnlyNote}>* Chỉ Admin mới có quyền bổ nhiệm Kế toán trưởng</Text>
                      )}
                    </View>
                    <View style={[styles.radioCircle, isSelected && styles.radioCircleSelected]}>
                      {isSelected && <View style={styles.radioInner} />}
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.accountantModalFooter}>
              <Pressable
                style={styles.accountantCancelBtn}
                onPress={() => setAccountantModalVisible(false)}
              >
                <Text style={styles.accountantCancelText}>Hủy</Text>
              </Pressable>
              <Pressable
                style={[styles.accountantConfirmBtn, assignAccountant.isPending && { opacity: 0.7 }]}
                disabled={assignAccountant.isPending}
                onPress={async () => {
                  if (!accountantTargetEmployee) return;
                  try {
                    const dept = accountantTargetEmployee.departmentLinks?.find((l: any) => l.isPrimary)?.department ||
                      accountantTargetEmployee.departmentLinks?.[0]?.department ||
                      (accountantTargetEmployee as any).department;
                    const deptId = dept?.id || (departments.find(d => d.name?.toLowerCase().includes('kế toán'))?.id);

                    await assignAccountant.mutateAsync({
                      userId: accountantTargetEmployee.id,
                      accountantRole: selectedAccountantRole,
                      departmentId: deptId,
                    });
                    setAccountantModalVisible(false);
                  } catch (e: any) {
                    // handled by react query
                  }
                }}
              >
                {assignAccountant.isPending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.accountantConfirmText}>Xác nhận phân quyền</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Confirm Modal */}
      <ConfirmModal
        visible={!!confirmAction}
        title={
          confirmAction?.type === 'appoint'
            ? confirmAction?.isHrDept ? 'Bổ nhiệm Trưởng phòng HR' : 'Xác nhận bổ nhiệm'
            : confirmAction?.type === 'revoke'
            ? 'Xác nhận thu hồi chức vụ'
            : confirmAction?.type === 'revoke_accountant'
            ? 'Thu hồi chức vụ Kế toán'
            : confirmAction?.type === 'error_inactive'
            ? 'Không thể bổ nhiệm'
            : confirmAction?.type === 'error_chief_accountant'
            ? 'Quyền hạn bị giới hạn'
            : confirmAction?.type === 'lock'
            ? 'Khóa tài khoản'
            : 'Mở khóa tài khoản'
        }
        message={
          confirmAction?.type === 'appoint'
            ? confirmAction?.isHrDept
              ? `Bạn có chắc chắn muốn bổ nhiệm ${confirmAction?.employeeName} làm Trưởng phòng Nhân sự? Tài khoản này sẽ tự động được cấp quyền Quản trị HR toàn công ty.`
              : `Bạn có chắc chắn muốn bổ nhiệm nhân viên ${confirmAction?.employeeName} làm Leader?`
            : confirmAction?.type === 'revoke'
            ? `Bạn có chắc chắn muốn thu hồi chức vụ Leader của nhân viên ${confirmAction?.employeeName}?`
            : confirmAction?.type === 'revoke_accountant'
            ? `Bạn có chắc chắn muốn thu hồi chức vụ Kế toán chuyên trách của ${confirmAction?.employeeName}? Nhân sự này sẽ trở về vị trí Kế toán viên thông thường.`
            : confirmAction?.type === 'error_inactive'
            ? 'Nhân viên này đang không trong trạng thái hoạt động nên không thể bổ nhiệm làm Leader.'
            : confirmAction?.type === 'error_chief_accountant'
            ? `Chỉ Quản trị viên hệ thống (Admin) mới có quyền bổ nhiệm, thay đổi chức vụ hoặc thu hồi đối với Kế toán trưởng (${confirmAction?.employeeName}).`
            : confirmAction?.type === 'lock'
            ? `Bạn có chắc chắn muốn khóa tài khoản của ${confirmAction?.employeeName}?`
            : `Bạn có chắc chắn muốn mở khóa tài khoản của ${confirmAction?.employeeName}?`
        }
        confirmLabel={
          confirmAction?.type === 'appoint'
            ? 'Bổ nhiệm'
            : confirmAction?.type === 'revoke' || confirmAction?.type === 'revoke_accountant'
            ? 'Thu hồi'
            : confirmAction?.type === 'error_inactive' || confirmAction?.type === 'error_chief_accountant'
            ? 'Đã hiểu'
            : confirmAction?.type === 'lock'
            ? 'Khóa'
            : 'Mở khóa'
        }
        hideCancel={confirmAction?.type === 'error_inactive' || confirmAction?.type === 'error_chief_accountant'}
        loading={updateEmployeeAny.isPending || assignLeader.isPending || revokeLeader.isPending || revokeAccountant.isPending}
        onCancel={() => setConfirmAction(null)}
        onConfirm={async () => {
          if (!confirmAction) return;
          if (confirmAction.type === 'error_inactive' || confirmAction.type === 'error_chief_accountant') {
            setConfirmAction(null);
            return;
          }
          try {
            if (confirmAction.type === 'appoint' && confirmAction.employeeId) {
              await assignLeader.mutateAsync({
                userId: confirmAction.employeeId,
                departmentId: confirmAction.departmentId || '',
              });
            } else if (confirmAction.type === 'revoke' && confirmAction.leaderRoleId) {
              await revokeLeader.mutateAsync(confirmAction.leaderRoleId);
            } else if (confirmAction.type === 'revoke_accountant' && confirmAction.employeeId) {
              await revokeAccountant.mutateAsync(confirmAction.employeeId);
            } else if ((confirmAction.type === 'lock' || confirmAction.type === 'unlock') && confirmAction.employeeId) {
              await updateEmployeeAny.mutateAsync({
                id: confirmAction.employeeId,
                status: confirmAction.type === 'lock' ? ('SUSPENDED' as any) : ('ACTIVE' as any),
              });
            }
            setConfirmAction(null);
          } catch {
            setConfirmAction(null);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#102739',
  },
  curvedSheet: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 20,
    backgroundColor: '#102739',
  },
  headerBackBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  title: {
    fontSize: 26,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 14,
    color: 'rgba(255, 255, 255, 0.72)',
    fontWeight: '500',
    marginTop: 4,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
  },
  addBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 40,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 48,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    padding: 0,
  },
  filterBtn: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  statusSegmentRow: {
    flexDirection: 'row',
    backgroundColor: '#EEF2F6',
    borderRadius: 14,
    padding: 4,
    marginBottom: 12,
  },
  statusSegmentBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusSegmentBtnActive: {
    backgroundColor: '#102739',
  },
  statusSegmentText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
  },
  statusSegmentTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  deptFilterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  deptFilterText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  employeeList: {
    gap: 12,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
    elevation: 1,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  employeeName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 2,
  },
  employeeCode: {
    fontSize: 13,
    fontWeight: '500',
    color: '#64748B',
    marginBottom: 2,
  },
  employeeDeptBranch: {
    fontSize: 13,
    color: '#64748B',
    marginBottom: 2,
  },
  employeePosition: {
    fontSize: 13,
    color: '#94A3B8',
  },
  employeeMetaTagsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  levelTagBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  levelTagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  vaultTagBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  vaultTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusBadgeActive: {
    backgroundColor: '#DCFCE7',
  },
  statusBadgeInactive: {
    backgroundColor: '#FEE2E2',
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  statusBadgeTextActive: {
    color: '#15803D',
  },
  statusBadgeTextInactive: {
    color: '#DC2626',
  },
  cardDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 14,
  },
  cardBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  viewProfileBtn: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  viewProfileText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  cardActionsRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconActionBtn: {
    padding: 4,
  },
  footerNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 20,
    marginBottom: 20,
  },
  footerNoteText: {
    fontSize: 13,
    color: '#64748B',
  },
  actionSheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  actionSheetContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 34,
  },
  actionSheetHeader: {
    alignItems: 'center',
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginBottom: 8,
  },
  actionSheetTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  actionSheetSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  actionSheetItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
  },
  actionSheetItemText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
  },
  actionSheetCancelBtn: {
    marginTop: 14,
    paddingVertical: 14,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionSheetCancelText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#64748B',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  accountantModalContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 34,
  },
  accountantModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginBottom: 12,
  },
  accountantModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  accountantModalSubtitle: {
    fontSize: 13,
    color: '#059669',
    fontWeight: '700',
    marginTop: 2,
  },
  modalCloseBtn: {
    padding: 6,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
  },
  accountantRoleCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    marginBottom: 10,
  },
  accountantRoleCardSelected: {
    borderColor: '#059669',
    backgroundColor: '#F0FDF4',
  },
  accountantRoleCardDisabled: {
    opacity: 0.65,
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
  },
  accountantRoleIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  accountantRoleTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    lineHeight: 18,
  },
  accountantRoleDesc: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 4,
    lineHeight: 16,
  },
  adminOnlyNote: {
    fontSize: 11,
    color: '#DC2626',
    fontWeight: '600',
    marginTop: 4,
  },
  radioCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
    marginTop: 4,
  },
  radioCircleSelected: {
    borderColor: '#059669',
    backgroundColor: '#FFFFFF',
  },
  radioInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#059669',
  },
  accountantModalFooter: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  accountantCancelBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountantCancelText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#64748B',
  },
  accountantConfirmBtn: {
    flex: 2,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountantConfirmText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
