import React, { useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets, SafeAreaView } from 'react-native-safe-area-context';
import ImageView from 'react-native-image-viewing';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useAuth } from '../../providers/AuthProvider';
import { useAppAlert } from '../../contexts/AlertContext';
import { useUserGuide } from '../../components/UserGuideManager';
import { EditProfileModal } from './components/EditProfileModal';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { DeleteAccountModal } from '../../components/DeleteAccountModal';
import { AvatarPicker } from './components/AvatarPicker';
import { formatSeniority } from '../../utils/seniority';
import { resolveFileUrl } from '../../utils/url';
import { useTabBarScroll } from '../../components/navigation/tabBarVisibility';

export function EmployeeProfileScreen() {
  const router = useRouter();
  const { user, logout } = useAuth();
  const { showGuideManual } = useUserGuide();
  const { showConfirm, showAlert } = useAppAlert();
  const insets = useSafeAreaInsets();
  const tabBarScroll = useTabBarScroll();

  const [isEditing, setIsEditing] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showPersonalInfoModal, setShowPersonalInfoModal] = useState(false);
  const [idCardZoomIndex, setIdCardZoomIndex] = useState<number | null>(null);
  const [reopenInfoAfterZoom, setReopenInfoAfterZoom] = useState(false);

  const isLeader =
    user?.roles?.includes('LEADER') ||
    user?.roles?.includes('BRANCH_MANAGER') ||
    user?.roles?.includes('ADMIN');

  // Accordion state: by default, Group 1 is open
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    group1: true,
    ops: false,
    settings: false,
  });

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleLogout = () => {
    showConfirm({
      title: 'Đăng xuất tài khoản?',
      message: 'Bạn có muốn đăng xuất khỏi ứng dụng?',
      confirmLabel: 'Đăng xuất',
      onConfirm: () => void logout(),
    });
  };

  const getInitials = (name?: string) => {
    if (!name) return 'NV';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'NV';
    if (parts.length === 1) return parts[0] ? parts[0].substring(0, 2).toUpperCase() : 'NV';
    const first = parts[0]?.charAt(0) || '';
    const last = parts[parts.length - 1]?.charAt(0) || '';
    return (first + last).toUpperCase() || 'NV';
  };

  const seniorityText = formatSeniority(user?.joinDate || (user as any)?.createdAt) || 'Chưa cập nhật';
  const userCodeText = user?.userCode || 'NV000008';
  const rawPosName = user?.position?.name;
  const roleLabel = isLeader
    ? rawPosName && !rawPosName.toLowerCase().includes('chuyên viên')
      ? rawPosName
      : 'Trưởng phòng / Quản lý'
    : rawPosName || 'Nhân viên';
  const departmentName = user?.department?.name || 'Phòng ban';

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#102739" translucent={false} />

      <ScrollView
        style={styles.scrollBody}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 80 },
        ]}
        showsVerticalScrollIndicator={false}
        onScroll={tabBarScroll.onScroll}
        scrollEventThrottle={16}
      >
        {/* ── Top Header (#102739) ── */}
        <View style={[styles.headerContainer, { paddingTop: Math.max(insets.top, 16) + 4 }]}>
          {/* Subtle Decorative Wave Curve Background */}
          <View style={styles.decorativeCurve} />

          <View style={styles.headerTopRow}>
            <View>
              <Text style={styles.brandTagline}>MOVIE LEGEND</Text>
              <Text style={styles.screenTitle}>Hồ sơ</Text>
            </View>

            <Pressable
              style={styles.helpBtn}
              onPress={showGuideManual}
              hitSlop={8}
              accessibilityLabel="Hướng dẫn sử dụng"
            >
              <Ionicons name="help-circle-outline" size={22} color="#FFFFFF" />
            </Pressable>
          </View>

          {/* ── Floating User Profile Card ── */}
          <View style={styles.profileCard}>
            <View style={styles.profileCardTop}>
              <View style={styles.avatarWrap}>
                <AvatarPicker getInitials={getInitials} />
              </View>

              <View style={styles.profileMetaCol}>
                <Text style={styles.userName} numberOfLines={1}>
                  {user?.fullName || 'Nhân sự'}
                </Text>
                <Text style={styles.userRole}>{roleLabel}</Text>
                <Text style={styles.userDepartment} numberOfLines={1}>
                  {departmentName}
                </Text>
                <View style={styles.statusRow}>
                  <View style={styles.statusDot} />
                  <Text style={styles.statusText}>Đang hoạt động</Text>
                </View>
              </View>
            </View>

            <View style={styles.profileDivider} />

            <View style={styles.profileCardBottom}>
              <View style={styles.profileStatCol}>
                <Text style={styles.profileStatLabel}>Mã nhân viên</Text>
                <Text style={styles.profileStatValue}>{userCodeText}</Text>
              </View>

              <View style={styles.statVerticalDivider} />

              <View style={styles.profileStatCol}>
                <Text style={styles.profileStatLabel}>Thâm niên</Text>
                <Text style={styles.profileStatValue}>{seniorityText}</Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.bodyContent}>
          {/* ── Card: Thông tin cá nhân ── */}
          <Pressable
            style={styles.personalInfoCard}
            onPress={() => setShowPersonalInfoModal(true)}
          >
            <View style={styles.personalIconBox}>
              <MaterialCommunityIcons name="card-account-details-outline" size={22} color="#102739" />
            </View>
            <View style={styles.personalTextWrap}>
              <Text style={styles.personalTitle}>Thông tin cá nhân</Text>
              <Text style={styles.personalSubtitle}>Liên hệ, phòng ban, ngày vào làm</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </Pressable>

          {/* ── Section: Tiện ích của tôi ── */}
          <View style={styles.sectionWrap}>
            <Text style={styles.sectionHeaderTitle}>Tiện ích của tôi</Text>
            <View style={styles.utilitiesRow}>
              {/* Bảng công */}
              <Pressable
                style={styles.utilityCard}
                onPress={() => router.push('/employee/timesheet' as any)}
              >
                <View style={styles.utilityIconWrap}>
                  <Ionicons name="calendar-outline" size={24} color="#0F172A" />
                </View>
                <Text style={styles.utilityTitle}>Bảng công</Text>
              </Pressable>

              {/* Phiếu lương */}
              <Pressable
                style={styles.utilityCard}
                onPress={() => router.push('/employee/payslip' as any)}
              >
                <View style={styles.utilityIconWrap}>
                  <View style={styles.payslipIconBox}>
                    <Text style={styles.payslipDollarText}>$</Text>
                  </View>
                </View>
                <Text style={styles.utilityTitle}>Phiếu lương</Text>
              </Pressable>

              {/* Chấm công */}
              <Pressable
                style={styles.utilityCard}
                onPress={() => router.push('/employee/attendance/history' as any)}
              >
                <View style={styles.utilityIconWrap}>
                  <Ionicons name="time-outline" size={24} color="#0F172A" />
                </View>
                <Text style={styles.utilityTitle}>Chấm công</Text>
                <Text style={styles.utilitySubtitle}>Lịch sử</Text>
              </Pressable>
            </View>
          </View>

          {/* ── Section: Không gian làm việc ── */}
          <View style={styles.sectionWrap}>
            <Text style={styles.sectionHeaderTitle}>Không gian làm việc</Text>

            {/* ── Accordion Group 1: Quản lý phòng ban (Leader) hoặc Công việc & Thủ tục (Employee) ── */}
            <View style={styles.accordionCard}>
              <Pressable
                style={styles.accordionHeader}
                onPress={() => toggleGroup('group1')}
              >
                <View style={styles.accordionIconBox}>
                  <MaterialCommunityIcons
                    name={isLeader ? 'account-group-outline' : 'clipboard-text-outline'}
                    size={22}
                    color="#102739"
                  />
                </View>
                <View style={styles.accordionTitleCol}>
                  <Text style={styles.accordionTitle}>
                    {isLeader ? 'Quản lý phòng ban' : 'Công việc & Thủ tục'}
                  </Text>
                  <Text style={styles.accordionSubtitle}>
                    {isLeader ? 'Phê duyệt, phân ca và nhân sự' : 'Đơn từ, ca làm và hợp đồng'}
                  </Text>
                </View>
                <Ionicons
                  name={expandedGroups.group1 ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color="#64748B"
                />
              </Pressable>

              {expandedGroups.group1 && (
                <View style={styles.accordionBody}>
                  {isLeader ? (
                    <>
                      {/* Sub-group: Phê duyệt & Điều phối */}
                      <View style={styles.subGroupSection}>
                        <Text style={styles.subGroupTitle}>Phê duyệt & Điều phối</Text>
                        <View style={styles.featureGrid}>
                          <FeatureItem
                            icon="clipboard-check-outline"
                            iconType="mci"
                            title="Duyệt đơn từ"
                            onPress={() => router.push('/leader/employee-requests' as any)}
                          />
                          <FeatureItem
                            icon="account-check-outline"
                            iconType="mci"
                            title="Duyệt tài khoản"
                            onPress={() => router.push('/leader/approvals/account' as any)}
                          />
                          <FeatureItem
                            icon="swap-horizontal"
                            iconType="mci"
                            title="Luân chuyển PB"
                            onPress={() => router.push('/leader/cross-department' as any)}
                          />
                          <FeatureItem
                            icon="help-circle-outline"
                            iconType="mci"
                            title="Yêu cầu VTTB"
                            onPress={() => showAlert('Thông báo', 'Chức năng đang được hoàn thiện.')}
                          />
                        </View>
                      </View>

                      <View style={styles.featureDivider} />

                      {/* Sub-group: Nhân sự & Lịch làm việc */}
                      <View style={styles.subGroupSection}>
                        <Text style={styles.subGroupTitle}>Nhân sự & Lịch làm việc</Text>
                        <View style={styles.featureGrid}>
                          <FeatureItem
                            icon="account-multiple"
                            iconType="mci"
                            title="Nhân sự phòng"
                            onPress={() => router.push('/leader/employees' as any)}
                          />
                          <FeatureItem
                            icon="file-document-outline"
                            iconType="mci"
                            title="Hợp đồng LĐ"
                            onPress={() => router.push('/leader/contracts' as any)}
                          />
                          <FeatureItem
                            icon="calendar-check"
                            iconType="mci"
                            title="Phân ca làm"
                            onPress={() => router.push('/leader/shift-management' as any)}
                          />
                          <FeatureItem
                            icon="calendar-sync-outline"
                            iconType="mci"
                            title="Đổi ca làm việc"
                            onPress={() => router.push('/leader/shift-swaps' as any)}
                          />
                          <FeatureItem
                            icon="folder-text-outline"
                            iconType="mci"
                            title="Tài liệu nội bộ"
                            onPress={() => router.push('/leader/documents' as any)}
                          />
                        </View>
                      </View>
                    </>
                  ) : (
                    <>
                      {/* Sub-group: Đơn từ & Ca làm việc */}
                      <View style={styles.subGroupSection}>
                        <Text style={styles.subGroupTitle}>Đơn từ & Ca làm việc</Text>
                        <View style={styles.featureGrid}>
                          <FeatureItem
                            icon="clipboard-text-outline"
                            iconType="mci"
                            title="Đơn từ của tôi"
                            onPress={() => router.push('/employee/requests' as any)}
                          />
                          <FeatureItem
                            icon="calendar-clock"
                            iconType="mci"
                            title="Lịch làm việc"
                            onPress={() => router.push('/employee/schedule' as any)}
                          />
                          <FeatureItem
                            icon="calendar-sync-outline"
                            iconType="mci"
                            title="Đổi ca làm việc"
                            onPress={() => router.push('/employee/shift-swaps' as any)}
                          />
                          <FeatureItem
                            icon="cube-send"
                            iconType="mci"
                            title="Yêu cầu VTTB"
                            onPress={() => showAlert('Thông báo', 'Chức năng đang được hoàn thiện.')}
                          />
                        </View>
                      </View>

                      <View style={styles.featureDivider} />

                      {/* Sub-group: Hợp đồng & Đãi ngộ */}
                      <View style={styles.subGroupSection}>
                        <Text style={styles.subGroupTitle}>Hợp đồng & Đãi ngộ</Text>
                        <View style={styles.featureGrid}>
                          <FeatureItem
                            icon="text-box-check-outline"
                            iconType="mci"
                            title="Hợp đồng LĐ"
                            onPress={() => router.push('/employee/contracts' as any)}
                          />
                          <FeatureItem
                            icon="ribbon-outline"
                            iconType="ionicons"
                            title="Cấp bậc nhân sự"
                            onPress={() => router.push('/employee/leveling' as any)}
                          />
                          <FeatureItem
                            icon="gift-outline"
                            iconType="ionicons"
                            title="Ví thưởng"
                            onPress={() => router.push('/employee/vault' as any)}
                          />
                          <FeatureItem
                            icon="folder-text-outline"
                            iconType="mci"
                            title="Tài liệu nội bộ"
                            onPress={() => router.push('/employee/documents' as any)}
                          />
                        </View>
                      </View>
                    </>
                  )}
                </View>
              )}
            </View>

            {/* ── Accordion Group 2: Vận hành & Trao đổi ── */}
            <View style={styles.accordionCard}>
              <Pressable
                style={styles.accordionHeader}
                onPress={() => toggleGroup('ops')}
              >
                <View style={styles.accordionIconBox}>
                  <MaterialCommunityIcons name="cube-outline" size={22} color="#102739" />
                </View>
                <View style={styles.accordionTitleCol}>
                  <Text style={styles.accordionTitle}>Vận hành & Trao đổi</Text>
                  <Text style={styles.accordionSubtitle}>Công việc, báo cáo và trao đổi</Text>
                </View>
                <Ionicons
                  name={expandedGroups.ops ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color="#64748B"
                />
              </Pressable>

              {expandedGroups.ops && (
                <View style={styles.accordionBody}>
                  <View style={styles.subGroupSection}>
                    <Text style={styles.subGroupTitle}>Công việc & Truyền thông</Text>
                    <View style={styles.featureGrid}>
                      <FeatureItem
                        icon="newspaper-outline"
                        iconType="ionicons"
                        title="Bảng tin"
                        onPress={() => router.push('/employee/news' as any)}
                      />
                      <FeatureItem
                        icon="chatbubbles-outline"
                        iconType="ionicons"
                        title="Nhóm Chat"
                        onPress={() => router.push('/employee/chat' as any)}
                      />
                      <FeatureItem
                        icon="briefcase-outline"
                        iconType="ionicons"
                        title="Công việc"
                        onPress={() => router.push('/employee/tasks' as any)}
                      />
                      <FeatureItem
                        icon="document-text-outline"
                        iconType="ionicons"
                        title="Báo cáo ngày"
                        onPress={() => router.push('/employee/daily-report' as any)}
                      />
                    </View>
                  </View>

                  <View style={styles.featureDivider} />

                  <View style={styles.subGroupSection}>
                    <Text style={styles.subGroupTitle}>Tài sản & Tiện ích khác</Text>
                    <View style={styles.featureGrid}>
                      <FeatureItem
                        icon="laptop"
                        iconType="mci"
                        title="Tài sản của tôi"
                        onPress={() => router.push('/employee/assets' as any)}
                      />
                      <FeatureItem
                        icon="robot"
                        iconType="mci"
                        title="Trợ lý AI"
                        onPress={() => router.push('/employee/ai-chat' as any)}
                      />
                      <FeatureItem
                        icon="message-draw"
                        iconType="mci"
                        title="Gửi góp ý"
                        onPress={() => router.push('/employee/feedbacks' as any)}
                      />
                    </View>
                  </View>
                </View>
              )}
            </View>

            {/* ── Accordion Group 3: Cài đặt ── */}
            <View style={styles.accordionCard}>
              <Pressable
                style={styles.accordionHeader}
                onPress={() => toggleGroup('settings')}
              >
                <View style={styles.accordionIconBox}>
                  <MaterialCommunityIcons name="cog-outline" size={22} color="#102739" />
                </View>
                <View style={styles.accordionTitleCol}>
                  <Text style={styles.accordionTitle}>Cài đặt</Text>
                  <Text style={styles.accordionSubtitle}>Bảo mật và tài khoản</Text>
                </View>
                <Ionicons
                  name={expandedGroups.settings ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color="#64748B"
                />
              </Pressable>

              {expandedGroups.settings && (
                <View style={styles.accordionBody}>
                  <View style={styles.subGroupSection}>
                    <Text style={styles.subGroupTitle}>Tài khoản & hệ thống</Text>
                    <View style={styles.featureGrid}>
                      <FeatureItem
                        icon="help-circle-outline"
                        iconType="ionicons"
                        title="Hướng dẫn sử dụng"
                        onPress={showGuideManual}
                      />
                      <FeatureItem
                        icon="lock-closed-outline"
                        iconType="ionicons"
                        title="Đổi mật khẩu"
                        onPress={() => setIsChangingPassword(true)}
                      />
                      <FeatureItem
                        icon="face-recognition"
                        iconType="mci"
                        title="Dữ liệu khuôn mặt"
                        onPress={() => router.push('/employee/update-face' as any)}
                      />
                      <FeatureItem
                        icon="shield-outline"
                        iconType="ionicons"
                        title="Quyền & Xóa tài khoản"
                        onPress={() => setIsDeleting(true)}
                      />
                    </View>
                  </View>
                </View>
              )}
            </View>
          </View>

          {/* ── Logout Button ── */}
          <Pressable style={styles.logoutBtn} onPress={handleLogout}>
            <MaterialCommunityIcons name="logout-variant" size={18} color="#B91C1C" />
            <Text style={styles.logoutBtnText}>Đăng xuất</Text>
          </Pressable>

          <Text style={styles.versionText}>Phiên bản 1.0.0</Text>
        </View>
      </ScrollView>

      {/* ── Modal: Thông tin cá nhân ── */}
      <Modal
        visible={showPersonalInfoModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowPersonalInfoModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalDragHandle} />

            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Thông tin cá nhân</Text>
              <Pressable
                onPress={() => setShowPersonalInfoModal(false)}
                hitSlop={8}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={22} color="#64748B" />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 440 }} showsVerticalScrollIndicator={false}>
              <View style={styles.infoModalCard}>
                <InfoItem label="Mã nhân viên" value={userCodeText} />
                <InfoItem label="Họ và tên" value={user?.fullName || 'Nhân sự'} />
                <InfoItem label="Số điện thoại" value={user?.phone || 'Chưa cập nhật'} />
                <InfoItem label="Email" value={user?.email || 'Chưa cập nhật'} />
                <InfoItem label="Phòng ban" value={departmentName} />
                <InfoItem label="Chức vụ" value={roleLabel} />
                <InfoItem
                  label="Dữ liệu khuôn mặt"
                  value={user?.hasFaceData ? 'Đã thiết lập' : 'Chưa thiết lập'}
                />
                <InfoItem
                  label="Ngày vào làm"
                  value={
                    user?.joinDate || (user as any)?.createdAt
                      ? new Date(user?.joinDate || (user as any)?.createdAt).toLocaleDateString('vi-VN')
                      : 'Chưa cập nhật'
                  }
                />
                <InfoItem label="Thâm niên" value={seniorityText} />
                <InfoItem
                  label="Ảnh CCCD 2 mặt"
                  value={
                    user?.idCardFrontUrl && user?.idCardBackUrl
                      ? 'Đã cập nhật đủ 2 mặt'
                      : user?.idCardFrontUrl || user?.idCardBackUrl
                        ? 'Mới cập nhật 1 mặt'
                        : 'Chưa cập nhật'
                  }
                  isLast
                />
              </View>

              {(user?.idCardFrontUrl || user?.idCardBackUrl) ? (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                  {user?.idCardFrontUrl ? (
                    <Pressable
                      style={{ flex: 1 }}
                      onPress={() => {
                        setShowPersonalInfoModal(false);
                        setReopenInfoAfterZoom(true);
                        setIdCardZoomIndex(0);
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '600', color: '#64748B', marginBottom: 4 }}>
                        Mặt trước
                      </Text>
                      <Image
                        source={{ uri: resolveFileUrl(user.idCardFrontUrl) || undefined }}
                        style={{ width: '100%', height: 96, borderRadius: 10, backgroundColor: '#E2E8F0' }}
                        resizeMode="cover"
                      />
                    </Pressable>
                  ) : null}
                  {user?.idCardBackUrl ? (
                    <Pressable
                      style={{ flex: 1 }}
                      onPress={() => {
                        setShowPersonalInfoModal(false);
                        setReopenInfoAfterZoom(true);
                        setIdCardZoomIndex(user?.idCardFrontUrl ? 1 : 0);
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '600', color: '#64748B', marginBottom: 4 }}>
                        Mặt sau
                      </Text>
                      <Image
                        source={{ uri: resolveFileUrl(user.idCardBackUrl) || undefined }}
                        style={{ width: '100%', height: 96, borderRadius: 10, backgroundColor: '#E2E8F0' }}
                        resizeMode="cover"
                      />
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              <Pressable
                style={styles.editContactBtn}
                onPress={() => {
                  setShowPersonalInfoModal(false);
                  setTimeout(() => setIsEditing(true), 280);
                }}
              >
                <Ionicons name="pencil-outline" size={16} color="#FFFFFF" />
                <Text style={styles.editContactBtnText}>Chỉnh sửa thông tin liên hệ</Text>
              </Pressable>
            </ScrollView>

            <SafeAreaView edges={['bottom']} />
          </View>
        </View>
      </Modal>

      {/* Existing Edit, Change Password & Delete Account Modals */}
      <EditProfileModal
        visible={isEditing}
        onClose={() => setIsEditing(false)}
        initialFullName={user?.fullName || ''}
        initialPhone={user?.phone || ''}
        initialEmail={user?.email || ''}
        initialIdCardFrontUrl={user?.idCardFrontUrl || ''}
        initialIdCardBackUrl={user?.idCardBackUrl || ''}
      />
      <ChangePasswordModal
        visible={isChangingPassword}
        onClose={() => setIsChangingPassword(false)}
      />
      <DeleteAccountModal
        visible={isDeleting}
        onClose={() => setIsDeleting(false)}
      />
      <ImageView
        images={[
          ...(user?.idCardFrontUrl ? [{ uri: resolveFileUrl(user.idCardFrontUrl) || '' }] : []),
          ...(user?.idCardBackUrl ? [{ uri: resolveFileUrl(user.idCardBackUrl) || '' }] : []),
        ].filter((item) => Boolean(item.uri))}
        imageIndex={idCardZoomIndex ?? 0}
        visible={idCardZoomIndex !== null}
        onRequestClose={() => {
          setIdCardZoomIndex(null);
          if (reopenInfoAfterZoom) {
            setReopenInfoAfterZoom(false);
            setShowPersonalInfoModal(true);
          }
        }}
        swipeToCloseEnabled
        doubleTapToZoomEnabled
      />
    </View>
  );
}

interface FeatureItemProps {
  icon: string;
  iconType?: 'mci' | 'ionicons';
  title: string;
  onPress: () => void;
}

function FeatureItem({ icon, iconType = 'mci', title, onPress }: FeatureItemProps) {
  return (
    <Pressable style={styles.featureItem} onPress={onPress}>
      <View style={styles.featureIconWrap}>
        {iconType === 'ionicons' ? (
          <Ionicons name={icon as any} size={20} color="#0F172A" />
        ) : (
          <MaterialCommunityIcons name={icon as any} size={20} color="#0F172A" />
        )}
      </View>
      <Text style={styles.featureItemText} numberOfLines={1}>
        {title}
      </Text>
    </Pressable>
  );
}

function InfoItem({
  label,
  value,
  isLast = false,
}: {
  label: string;
  value: string;
  isLast?: boolean;
}) {
  return (
    <View style={[styles.infoItemRow, isLast && { borderBottomWidth: 0 }]}>
      <Text style={styles.infoItemLabel}>{label}</Text>
      <Text style={styles.infoItemValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F5F7FA',
  },
  scrollBody: {
    flex: 1,
  },
  scrollContent: {},

  /* ── Header (#102739) ── */
  headerContainer: {
    backgroundColor: '#102739',
    paddingHorizontal: 16,
    paddingBottom: 24,
    position: 'relative',
    overflow: 'hidden',
  },
  decorativeCurve: {
    position: 'absolute',
    top: -40,
    right: -40,
    width: 200,
    height: 200,
    borderRadius: 100,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  brandTagline: {
    fontSize: 11,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.7)',
    letterSpacing: 2,
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 2,
    letterSpacing: -0.3,
  },
  helpBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* ── Profile Card ── */
  profileCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 4,
  },
  profileCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  avatarWrap: {},
  profileMetaCol: {
    flex: 1,
  },
  userName: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  userRole: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 1,
  },
  userDepartment: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 1,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#16A34A',
    marginRight: 6,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#16A34A',
  },
  profileDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 12,
  },
  profileCardBottom: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  profileStatCol: {
    flex: 1,
  },
  profileStatLabel: {
    fontSize: 12,
    color: '#64748B',
  },
  profileStatValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 2,
  },
  statVerticalDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 12,
  },

  /* ── Body Content ── */
  bodyContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },

  /* ── Thông tin cá nhân Card ── */
  personalInfoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 16,
  },
  personalIconBox: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#E7F0F7',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  personalTextWrap: {
    flex: 1,
  },
  personalTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  personalSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },

  /* ── Sections ── */
  sectionWrap: {
    marginBottom: 16,
  },
  sectionHeaderTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 10,
  },

  /* ── Utilities Row ── */
  utilitiesRow: {
    flexDirection: 'row',
    gap: 10,
  },
  utilityCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 90,
  },
  utilityIconWrap: {
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  payslipIconBox: {
    width: 20,
    height: 26,
    borderRadius: 4,
    borderWidth: 1.8,
    borderColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  payslipDollarText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: -1,
  },
  utilityTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 8,
  },
  utilitySubtitle: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },

  /* ── Accordion Cards ── */
  accordionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 10,
  },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  accordionIconBox: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#E7F0F7',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  accordionTitleCol: {
    flex: 1,
  },
  accordionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  accordionSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },

  /* Accordion Body */
  accordionBody: {
    marginTop: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  subGroupSection: {
    marginVertical: 4,
  },
  subGroupTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
    marginBottom: 10,
  },
  featureGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 8,
  },
  featureItem: {
    width: '50%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    paddingRight: 6,
  },
  featureIconWrap: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  featureItemText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
    flex: 1,
  },
  featureDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 10,
  },

  /* ── Logout Button ── */
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    marginTop: 6,
  },
  logoutBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#B91C1C',
  },
  versionText: {
    textAlign: 'center',
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 6,
  },

  /* ── Personal Info Modal ── */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
  },
  modalDragHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalCloseBtn: {
    padding: 4,
  },
  infoModalCard: {
    backgroundColor: '#F5F7FA',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  infoItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#EDF2F7',
  },
  infoItemLabel: {
    fontSize: 13,
    color: '#64748B',
  },
  infoItemValue: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  editContactBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#102739',
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 4,
    marginBottom: 12,
  },
  editContactBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
