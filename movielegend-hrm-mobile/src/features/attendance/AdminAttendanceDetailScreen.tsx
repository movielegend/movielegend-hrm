import React, { useState, useMemo } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  Text,
  Pressable,
  Image,
  Modal,
  Linking,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { useAttendanceDetail, useReassignTikTokLiveSession } from '../../hooks/useAttendance';
import { useLiveChannels } from '../../hooks/useShifts';
import { SelectModal, type SelectOption } from '../../components/SelectModal';
import { CustomAlert } from '../../components/CustomAlert';
import { LoadingState } from '../../components/LoadingState';
import { EmptyState } from '../../components/EmptyState';
import { assertSocketUrl } from '../../constants/env';
import { normalizeApiError } from '../../utils/api-error';
import {
  formatLiveClockTime,
  formatMinutesToDuration,
  getTikTokMatchBadge,
  isLiveDepartmentNameOrCode,
} from './live-reconciliation.utils';

function getAbsoluteImageUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('http')) return url;
  return `${assertSocketUrl()}${url.startsWith('/') ? '' : '/'}${url}`;
}

// Avatar with fallback Initials
function UserInitialAvatar({ name, uri, size = 52 }: { name: string; uri?: string | null; size?: number }) {
  const initials = useMemo(() => {
    if (!name) return 'ML';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'ML';
    if (parts.length === 1) return (parts[0] || '').slice(0, 2).toUpperCase();
    const first = parts[0]?.[0] || '';
    const last = parts[parts.length - 1]?.[0] || '';
    return (first + last).toUpperCase() || 'ML';
  }, [name]);

  const absoluteUri = getAbsoluteImageUrl(uri);

  if (absoluteUri) {
    return (
      <Image
        source={{ uri: absoluteUri }}
        style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#E2E8F0' }}
      />
    );
  }

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: '#E2E8F0',
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <Text style={{ color: '#102739', fontSize: 16, fontWeight: '800' }}>{initials}</Text>
    </View>
  );
}

export function AdminAttendanceDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: detail, isLoading } = useAttendanceDetail(id);
  const reassignMutation = useReassignTikTokLiveSession();
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [reassignModalVisible, setReassignModalVisible] = useState(false);

  const isLiveContext = useMemo(() => {
    if (!detail) return false;
    return (
      Boolean(detail.isLiveDepartment) ||
      isLiveDepartmentNameOrCode(
        detail.department?.name || detail.shiftAssignment?.department?.name,
        detail.department?.code || detail.shiftAssignment?.department?.code
      ) ||
      Boolean(detail.liveChannelName || detail.tiktokStartTime || detail.tiktokSessions?.length)
    );
  }, [detail]);

  const liveChannelsQuery = useLiveChannels(isLiveContext);
  const liveChannelOptions: SelectOption[] = useMemo(
    () =>
      (liveChannelsQuery.data || []).map((ch) => ({
        id: ch.id,
        label: ch.name,
        subtitle: ch.tiktokHandle ? `${ch.tiktokHandle} • ID: ${ch.liveCreatorId}` : `ID: ${ch.liveCreatorId}`,
        raw: ch,
      })),
    [liveChannelsQuery.data]
  );

  if (isLoading) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <LoadingState />
      </SafeAreaView>
    );
  }

  if (!detail) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <EmptyState title="Không tìm thấy chi tiết chấm công" />
      </SafeAreaView>
    );
  }

  const user = (detail as any).user;
  const name = user?.profile?.fullName || user?.userCode || 'Nhân viên';
  const role = user?.profile?.role || (user?.roles && user.roles[0]) || 'Nhân viên';
  const avatarUrl = user?.profile?.avatarUrl;

  // Work Date formatted: "Thứ Tư, 07/10/2026"
  const dateObj = new Date(detail.workDate || detail.checkInAt);
  const daysOfWeek = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const dayName = daysOfWeek[dateObj.getDay()];
  const dd = String(dateObj.getDate()).padStart(2, '0');
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const yyyy = dateObj.getFullYear();
  const formattedDateStr = `${dayName}, ${dd}/${mm}/${yyyy}`;

  // Check-in Time: "09:05"
  const checkInTime = detail.checkInAt
    ? new Date(detail.checkInAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : '--:--';

  // Check-out Time:
  const checkOutTime = detail.checkOutAt
    ? new Date(detail.checkOutAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : null;

  // Coordinates
  const gps = (detail as any).gps;
  const checkInLat = gps?.checkInLatitude;
  const checkInLng = gps?.checkInLongitude;
  const coordsStr = checkInLat && checkInLng ? `${checkInLat}, ${checkInLng}` : '21.0230039, 105.8388531';

  // Check-in Photo
  const photoUrl = getAbsoluteImageUrl((detail as any).photo?.fileUrl);
  const checkOutPhotoUrl = getAbsoluteImageUrl((detail as any).checkOutPhoto?.fileUrl);

  const openMap = () => {
    if (checkInLat && checkInLng) {
      const url = Platform.select({
        ios: `maps:0,0?q=${checkInLat},${checkInLng}`,
        android: `geo:0,0?q=${checkInLat},${checkInLng}`,
        default: `https://maps.google.com/?q=${checkInLat},${checkInLng}`,
      });
      void Linking.openURL(url);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>


      {/* 2. Title with Back Arrow */}
      <View style={styles.titleRow}>
        <Pressable onPress={() => router.back()} style={styles.backBtn} hitSlop={8}>
          <Ionicons name="chevron-back" size={24} color="#0F172A" />
        </Pressable>
        <Text style={styles.screenTitle}>Chi tiết chấm công</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Card 1: User Profile & Present Badge */}
        <View style={styles.userCard}>
          <UserInitialAvatar name={name} uri={avatarUrl} size={50} />

          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.userName} numberOfLines={1}>{name}</Text>
            <Text style={styles.userRole}>{role}</Text>
          </View>

          <View style={styles.presentBadge}>
            <View style={styles.presentDot} />
            <Text style={styles.presentBadgeText}>Có mặt</Text>
          </View>
        </View>

        {/* Card 2: Date Selector Pill Card */}
        <View style={styles.dateCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            <Ionicons name="calendar-outline" size={18} color="#0F172A" />
            <Text style={styles.dateCardText}>{formattedDateStr}</Text>
          </View>
          <Ionicons name="chevron-down" size={16} color="#64748B" />
        </View>

        {/* Card 3: Dark Green Hero Card (GIỜ CHECK-IN 09:05) */}
        <View style={styles.checkInHeroCard}>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroPreTitle}>GIỜ CHECK-IN</Text>
            <Text style={styles.heroTimeText}>{checkInTime}</Text>
            <Text style={styles.heroSubText}>Đã ghi nhận check-in</Text>
          </View>

          <View style={styles.heroClockCircle}>
            <Ionicons name="time-outline" size={32} color="#FFFFFF" />
          </View>
        </View>

        {/* Section Heading: Thông tin check-in */}
        <Text style={styles.sectionHeading}>Thông tin check-in</Text>

        {/* Card 4: Vị trí ghi nhận */}
        <View style={styles.locationCard}>
          <View style={styles.locIconWrapper}>
            <Ionicons name="location-outline" size={20} color="#102739" />
          </View>

          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.locTitle}>Vị trí ghi nhận</Text>
            <Text style={styles.locCoords}>{coordsStr}</Text>
          </View>

          <Pressable onPress={openMap} style={styles.seeMapBtn} hitSlop={6}>
            <Text style={styles.seeMapText}>Xem trên bản đồ</Text>
            <Ionicons name="arrow-forward-outline" size={12} color="#0F172A" style={{ transform: [{ rotate: '-45deg' }] }} />
          </Pressable>
        </View>

        {/* Card 5: Ảnh check-in */}
        <View style={styles.photoCard}>
          <View style={styles.photoCardHeader}>
            <Text style={styles.photoCardTitle}>Ảnh check-in</Text>
            {photoUrl && (
              <Pressable onPress={() => setSelectedImage(photoUrl)} hitSlop={8}>
                <Ionicons name="open-outline" size={18} color="#64748B" />
              </Pressable>
            )}
          </View>

          <View style={styles.photoCardBody}>
            {/* Thumbnail Image */}
            {photoUrl ? (
              <Pressable onPress={() => setSelectedImage(photoUrl)}>
                <Image source={{ uri: photoUrl }} style={styles.checkInThumbnail} />
              </Pressable>
            ) : (
              <View style={[styles.checkInThumbnail, styles.photoPlaceholder]}>
                <Ionicons name="image-outline" size={32} color="#94A3B8" />
              </View>
            )}

            {/* Info next to photo */}
            <View style={{ flex: 1, marginLeft: 16, justifyContent: 'center' }}>
              <Text style={styles.photoRecordedLabel}>Ghi nhận lúc</Text>
              <Text style={styles.photoRecordedTime}>{checkInTime}</Text>

              {photoUrl && (
                <Pressable onPress={() => setSelectedImage(photoUrl)} style={styles.viewPhotoLink} hitSlop={6}>
                  <Text style={styles.viewPhotoLinkText}>Xem ảnh</Text>
                  <Ionicons name="arrow-forward-outline" size={12} color="#102739" style={{ transform: [{ rotate: '-45deg' }] }} />
                </Pressable>
              )}
            </View>
          </View>
        </View>

        {/* Card 6: Check-out */}
        <View style={styles.checkOutCard}>
          <View style={styles.checkOutIconWrapper}>
            <Ionicons name="time-outline" size={20} color="#64748B" />
          </View>

          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.checkOutTitle}>Check-out</Text>
            <Text style={styles.checkOutSubText}>
              {checkOutTime ? `Ghi nhận lúc ${checkOutTime}` : 'Chưa ghi nhận'}
            </Text>
          </View>
        </View>

        {/* Card 7: Ghi chú / Lý do ra ca sớm */}
        {Boolean(detail.notes?.trim()) && (
          <View style={styles.notesCard}>
            <View style={styles.notesIconWrapper}>
              <Ionicons name="document-text-outline" size={20} color="#B45309" />
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={styles.notesTitle}>Ghi chú / Lý do</Text>
              <Text style={styles.notesText}>{detail.notes}</Text>
            </View>
          </View>
        )}

        {/* Card 8: Đối chiếu & Minh chứng phòng Live */}
        {(() => {
          const proofPhotos = (detail.liveProofPhotos || [])
            .map((p) => getAbsoluteImageUrl(p.file?.fileUrl))
            .filter((u): u is string => Boolean(u));

          if (!isLiveContext && proofPhotos.length === 0) return null;

          const workedMins =
            typeof detail.appWorkedMinutes === 'number'
              ? detail.appWorkedMinutes
              : typeof detail.workedMinutes === 'number'
              ? detail.workedMinutes
              : detail.checkInAt && detail.checkOutAt
              ? Math.max(0, Math.floor((new Date(detail.checkOutAt).getTime() - new Date(detail.checkInAt).getTime()) / 60000))
              : null;
          const workedText = workedMins !== null ? formatMinutesToDuration(workedMins) : '--';
          const surplusMins =
            typeof detail.appOvertimeMinutes === 'number'
              ? detail.appOvertimeMinutes
              : typeof detail.overtimeMinutes === 'number'
              ? detail.overtimeMinutes
              : workedMins !== null && workedMins > 290
              ? workedMins - 290
              : 0;
          const surplusText = surplusMins > 0 ? formatMinutesToDuration(surplusMins) : '0p';
          const isEnough = workedMins !== null ? workedMins >= 290 : null;

          const liveChannelDisplay =
            detail.liveChannelName ||
            detail.shiftAssignment?.liveChannelName ||
            detail.shiftAssignment?.liveChannel?.name ||
            'Chưa gán kênh Live';
          const tiktokBadge = getTikTokMatchBadge(detail.tiktokMatchStatus);
          const tiktokTotalText =
            detail.tiktokDurationFormatted || formatMinutesToDuration(detail.tiktokTotalMinutes);
          const sessions = detail.tiktokSessions || [];

          return (
            <View style={styles.liveCard}>
              <View style={styles.liveCardHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <Ionicons name="videocam-outline" size={20} color="#0F766E" />
                  <Text style={styles.liveCardTitle}>Đối chiếu phiên Live</Text>
                </View>
                {workedMins !== null && (
                  <View style={[styles.liveStatusPill, { backgroundColor: isEnough ? '#DCFCE7' : '#FEF3C7' }]}>
                    <Text style={[styles.liveStatusPillText, { color: isEnough ? '#15803D' : '#B45309' }]}>
                      {workedText} {isEnough ? '· Đủ công' : '· Chưa đủ 4h50p'}
                    </Text>
                  </View>
                )}
              </View>

              {/* Channel & TikTok Match Status Row */}
              <View style={styles.liveChannelRow}>
                <View style={styles.liveChannelPill}>
                  <Ionicons name="radio-outline" size={14} color="#0F766E" />
                  <Text style={styles.liveChannelPillText} numberOfLines={1}>
                    {liveChannelDisplay}
                  </Text>
                </View>
                <View
                  style={[
                    styles.tiktokMatchPill,
                    { backgroundColor: tiktokBadge.bgColor, borderColor: tiktokBadge.borderColor },
                  ]}
                >
                  <Text style={[styles.tiktokMatchPillText, { color: tiktokBadge.textColor }]}>
                    {tiktokBadge.label}
                  </Text>
                </View>
                <Pressable
                  style={styles.reassignBtn}
                  onPress={() => setReassignModalVisible(true)}
                  hitSlop={6}
                  disabled={reassignMutation.isPending}
                >
                  <Ionicons name="swap-horizontal" size={13} color="#102739" />
                  <Text style={styles.reassignBtnText}>Đổi kênh</Text>
                </Pressable>
              </View>

              {/* App vs TikTok Metrics Grid */}
              <View style={styles.reconGrid}>
                <View style={styles.reconBox}>
                  <Text style={styles.reconLabel}>Vào / Ra (App)</Text>
                  <Text style={styles.reconValue}>
                    {checkInTime} – {checkOutTime || '--:--'}
                  </Text>
                </View>
                <View style={styles.reconBox}>
                  <Text style={styles.reconLabel}>Giờ thực tế (App)</Text>
                  <Text style={styles.reconValue}>{workedText}</Text>
                </View>
                <View style={styles.reconBox}>
                  <Text style={styles.reconLabel}>Giờ dư (Live)</Text>
                  <Text style={styles.reconValue}>{surplusText}</Text>
                </View>
              </View>

              <View style={[styles.reconGrid, { marginTop: 8 }]}>
                <View style={[styles.reconBox, { flex: 1.4 }]}>
                  <Text style={styles.reconLabel}>Bắt đầu – Kết thúc (TikTok)</Text>
                  <Text style={styles.reconValue}>
                    {detail.tiktokStartTime || detail.tiktokEndTime
                      ? `${formatLiveClockTime(detail.tiktokStartTime)} – ${formatLiveClockTime(detail.tiktokEndTime)}`
                      : 'Chưa có dữ liệu'}
                  </Text>
                </View>
                <View style={styles.reconBox}>
                  <Text style={styles.reconLabel}>Tổng TG Live</Text>
                  <Text style={[styles.reconValue, { color: '#0F766E' }]}>{tiktokTotalText}</Text>
                </View>
              </View>

              {/* Short sessions breakdown if split into multiple sessions */}
              {sessions.length > 0 && (
                <View style={styles.sessionsList}>
                  <Text style={styles.sessionsTitle}>
                    Chi tiết phiên TikTok ({sessions.length} phiên)
                  </Text>
                  {sessions.map((sess, idx) => (
                    <View key={sess.id || sess.sessionId || idx} style={styles.sessionRow}>
                      <Text style={styles.sessionIndex}>Phiên {idx + 1}</Text>
                      <Text style={styles.sessionTime}>
                        {formatLiveClockTime(sess.startTime)} – {formatLiveClockTime(sess.endTime)}
                      </Text>
                      <Text style={styles.sessionDur}>
                        {sess.durationFormatted || formatMinutesToDuration(sess.durationMinutes)}
                      </Text>
                    </View>
                  ))}
                </View>
              )}

              <Text style={[styles.sessionsTitle, { marginTop: 12, marginBottom: 8 }]}>
                Ảnh minh chứng ca Live
              </Text>
              {proofPhotos.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.livePhotoList}>
                  {proofPhotos.map((uri, idx) => (
                    <Pressable key={`${uri}_${idx}`} onPress={() => setSelectedImage(uri)} style={styles.livePhotoItem}>
                      <Image source={{ uri }} style={styles.livePhotoThumb} />
                    </Pressable>
                  ))}
                </ScrollView>
              ) : (
                <Text style={styles.liveEmptyText}>Chưa có ảnh minh chứng ca Live được tải lên</Text>
              )}
            </View>
          );
        })()}
      </ScrollView>

      {/* Fullscreen Image Modal */}
      {selectedImage && (
        <Modal visible={true} transparent={true} animationType="fade">
          <View style={styles.imageModalOverlay}>
            <Pressable style={styles.imageModalClose} onPress={() => setSelectedImage(null)}>
              <Ionicons name="close-circle" size={36} color="#FFF" />
            </Pressable>
            <Image source={{ uri: selectedImage }} style={styles.imageModalPreview} />
          </View>
        </Modal>
      )}

      {/* Reassign Live Channel Modal */}
      <SelectModal
        visible={reassignModalVisible}
        title="Gán lại Kênh Live (Đứng chéo kênh)"
        options={liveChannelOptions}
        isLoading={liveChannelsQuery.isLoading}
        selectedValue={detail.liveChannelId || detail.shiftAssignment?.liveChannelId || undefined}
        onSelect={(opt) => {
          const chRaw = (opt as any).raw;
          void reassignMutation
            .mutateAsync({
              attendanceRecordId: detail.id,
              userId: detail.userId,
              workDate: detail.workDate,
              liveChannelId: opt.id,
              liveCreatorId: chRaw?.liveCreatorId || opt.id,
            })
            .then(() => {
              CustomAlert.alert('Thành công', `Đã gán lại kênh "${opt.label}" cho ngày công này.`);
            })
            .catch((err) => {
              CustomAlert.alert('Lỗi', normalizeApiError(err).message);
            });
        }}
        onClose={() => setReassignModalVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F5F7FA',
  },
  brandHeader: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 4,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  brandTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#102739',
    letterSpacing: -0.3,
  },
  brandSubtitle: {
    fontSize: 9,
    fontWeight: '800',
    color: '#2563EB',
    letterSpacing: 1.5,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  backBtn: {
    padding: 4,
  },
  screenTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: -0.5,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 60,
    gap: 14,
  },
  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
    elevation: 1,
  },
  userName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 2,
  },
  userRole: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  presentBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E7F0F7',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    gap: 6,
  },
  presentDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#22C55E',
  },
  presentBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#102739',
  },
  dateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  dateCardText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  checkInHeroCard: {
    backgroundColor: '#102739', // Deep forest green matching template
    borderRadius: 20,
    padding: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#102739',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 4,
  },
  heroPreTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#86EFAC',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  heroTimeText: {
    fontSize: 38,
    fontWeight: '900',
    color: '#FFFFFF',
    lineHeight: 44,
  },
  heroSubText: {
    fontSize: 13,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.8)',
    marginTop: 2,
  },
  heroClockCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.4)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  sectionHeading: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 4,
  },
  locationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  locIconWrapper: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#E7F0F7',
    justifyContent: 'center',
    alignItems: 'center',
  },
  locTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  locCoords: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  seeMapBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  seeMapText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F172A',
  },
  photoCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  photoCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  photoCardTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  photoCardBody: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  checkInThumbnail: {
    width: 100,
    height: 100,
    borderRadius: 14,
    backgroundColor: '#E2E8F0',
  },
  photoPlaceholder: {
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderStyle: 'dashed',
  },
  photoRecordedLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
  },
  photoRecordedTime: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginVertical: 4,
  },
  viewPhotoLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginTop: 2,
  },
  viewPhotoLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#102739',
  },
  checkOutCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  checkOutIconWrapper: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkOutTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  checkOutSubText: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 2,
  },
  notesCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FFFBEB',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  notesIconWrapper: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#FEF3C7',
    justifyContent: 'center',
    alignItems: 'center',
  },
  notesTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#92400E',
  },
  notesText: {
    fontSize: 13,
    color: '#78350F',
    marginTop: 3,
    lineHeight: 19,
  },
  liveCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#CCFBF1',
    marginTop: 12,
  },
  liveCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    flexWrap: 'wrap',
    gap: 8,
  },
  liveCardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  liveStatusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  liveStatusPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  livePhotoList: {
    flexDirection: 'row',
    gap: 10,
  },
  livePhotoItem: {
    width: 104,
    height: 104,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  livePhotoThumb: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  liveEmptyText: {
    fontSize: 13,
    color: '#64748B',
    fontStyle: 'italic',
  },
  imageModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.95)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageModalClose: {
    position: 'absolute',
    top: 50,
    right: 20,
    zIndex: 10,
  },
  imageModalPreview: {
    width: '90%',
    height: '80%',
    resizeMode: 'contain',
  },
  liveChannelRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  liveChannelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  liveChannelPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F766E',
  },
  tiktokMatchPill: {
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  tiktokMatchPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  reassignBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    marginLeft: 'auto',
  },
  reassignBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#102739',
  },
  reconGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  reconBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  reconLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
  },
  reconValue: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 2,
  },
  sessionsList: {
    marginTop: 10,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    gap: 6,
  },
  sessionsTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sessionIndex: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  sessionTime: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  sessionDur: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F766E',
  },
});
