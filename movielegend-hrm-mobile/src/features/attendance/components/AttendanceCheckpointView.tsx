import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
// @ts-expect-error Platform-specific Maps module resolved by Metro (.native.tsx / .web.tsx)
import MapView, { Marker, PROVIDER_GOOGLE } from '../../../lib/Maps';

import { Screen } from '../../../components/Screen';
import { colors } from '../../../theme/colors';
import { spacing } from '../../../theme/spacing';
import type { NetworkQualityInfo } from '../../../hooks/useNetworkQuality';
import { LiveNetworkPingBadge } from './LiveNetworkPingBadge';
import { NetworkQualityWarningModal } from './NetworkQualityWarningModal';
import { AttendanceCamera } from '../AttendanceCamera';

interface ShiftLike {
  shift?: {
    name?: string | null;
    startTime?: string | null;
    endTime?: string | null;
  } | null;
}

interface AttendanceCheckpointViewProps {
  mode: 'in' | 'out';
  title: string;
  cameraTitle: string;
  confirmLabel: string;
  confirmAccentColor?: string;
  hideClockPill?: boolean;
  onBack: () => void;
  banner?: React.ReactNode;
  location: Location.LocationObject | null;
  locationError: string | null;
  isRefreshingLocation: boolean;
  onRefreshLocation: () => void;
  qualityInfo: NetworkQualityInfo;
  isPingChecking: boolean;
  onRefreshPing: () => void;
  scheduleLoading: boolean;
  todayShift?: ShiftLike | null;
  loading: boolean;
  onConfirm: () => void;
  isCameraVisible: boolean;
  onCloseCamera: () => void;
  onCapturePhoto: (uri: string) => Promise<void>;
  onCameraSuccess: () => void;
  isWeakNetworkModalVisible: boolean;
  onWeakNetworkProceed: () => void;
  onWeakNetworkCancel: () => void;
}

function formatLiveClock(now: Date) {
  const time = now.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const date = now.toLocaleDateString('vi-VN', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  return { time, date };
}

export function AttendanceCheckpointView({
  mode,
  title,
  cameraTitle,
  confirmLabel,
  confirmAccentColor,
  hideClockPill = false,
  onBack,
  banner,
  location,
  locationError,
  isRefreshingLocation,
  onRefreshLocation,
  qualityInfo,
  isPingChecking,
  onRefreshPing,
  scheduleLoading,
  todayShift,
  loading,
  onConfirm,
  isCameraVisible,
  onCloseCamera,
  onCapturePhoto,
  onCameraSuccess,
  isWeakNetworkModalVisible,
  onWeakNetworkProceed,
  onWeakNetworkCancel,
}: AttendanceCheckpointViewProps) {
  const insets = useSafeAreaInsets();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const { time, date } = formatLiveClock(now);
  const isCheckOut = mode === 'out';
  const ctaColor = confirmAccentColor ?? (isCheckOut ? '#BE123C' : colors.primary);

  const gpsReady = Boolean(location && !locationError);

  return (
    <Screen>
      {/* Clean Header with Live Time */}
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressedSoft]}
          hitSlop={10}
        >
          <MaterialCommunityIcons name="chevron-left" size={26} color={colors.primary} />
        </Pressable>

        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{title}</Text>
          <Text style={styles.headerDate}>{date}</Text>
        </View>

        {hideClockPill ? (
          <View style={{ width: 40 }} />
        ) : (
          <View style={styles.clockPill}>
            <View
              style={[
                styles.clockDot,
                { backgroundColor: isCheckOut ? '#E11D48' : '#22C55E' },
              ]}
            />
            <Text style={styles.clockText}>{time}</Text>
          </View>
        )}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: 112 + Math.max(insets.bottom, 16) },
        ]}
      >
        {banner}

        {/* Map & GPS Card */}
        <View style={styles.mapCard}>
          <View style={styles.mapViewport}>
            {location ? (
              <MapView
                style={styles.map}
                provider={PROVIDER_GOOGLE}
                initialRegion={{
                  latitude: location.coords.latitude,
                  longitude: location.coords.longitude,
                  latitudeDelta: 0.008,
                  longitudeDelta: 0.008,
                }}
              >
                <Marker
                  coordinate={{
                    latitude: location.coords.latitude,
                    longitude: location.coords.longitude,
                  }}
                />
              </MapView>
            ) : (
              <View style={styles.mapPlaceholder}>
                <ActivityIndicator color={colors.primary} />
                <Text style={styles.mapPlaceholderText}>
                  {locationError || 'Đang xác định tọa độ GPS...'}
                </Text>
              </View>
            )}

            {/* Top-left GPS status pill */}
            <View
              style={[
                styles.gpsOverlayPill,
                gpsReady ? styles.gpsOverlayReady : styles.gpsOverlayPending,
              ]}
            >
              <View
                style={[
                  styles.gpsDot,
                  { backgroundColor: gpsReady ? '#16A34A' : '#D97706' },
                ]}
              />
              <Text
                style={[
                  styles.gpsOverlayText,
                  { color: gpsReady ? '#166534' : '#92400E' },
                ]}
              >
                {gpsReady ? 'GPS sẵn sàng' : locationError ? 'Lỗi GPS' : 'Đang định vị...'}
              </Text>
            </View>

            {/* Bottom-right refresh button */}
            <Pressable
              style={({ pressed }) => [styles.refreshPillBtn, pressed && styles.pressedSoft]}
              onPress={onRefreshLocation}
              disabled={isRefreshingLocation}
            >
              {isRefreshingLocation ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <MaterialCommunityIcons name="crosshairs-gps" size={15} color={colors.primary} />
              )}
              <Text style={styles.refreshPillText}>
                {isRefreshingLocation ? 'Đang tải...' : 'Làm mới vị trí'}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Network & Ping Section */}
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardLabel}>Kết nối & Độ trễ mạng</Text>
            <Text style={styles.connectionMeta}>
              {qualityInfo.level === 'OFFLINE' ? 'Ngoại tuyến' : qualityInfo.connectionType}
            </Text>
          </View>

          <LiveNetworkPingBadge
            quality={qualityInfo}
            isChecking={isPingChecking}
            onRefresh={onRefreshPing}
          />

          <View style={styles.networkStatusRow}>
            <View style={styles.networkIconWrap}>
              <MaterialCommunityIcons
                name={
                  qualityInfo.connectionType.includes('Di động')
                    ? 'signal-cellular-3'
                    : qualityInfo.level === 'OFFLINE'
                    ? 'wifi-off'
                    : 'wifi'
                }
                size={18}
                color={colors.primary}
              />
            </View>
            <View style={styles.networkTextCol}>
              <Text style={styles.networkTitle}>
                {qualityInfo.level === 'OFFLINE'
                  ? 'Không có kết nối Internet'
                  : 'Đã kết nối máy chủ chấm công'}
              </Text>
              <Text style={styles.networkSub}>
                {qualityInfo.isWeak
                  ? 'Tín hiệu yếu, quá trình xác thực có thể chậm hơn'
                  : 'Đường truyền ổn định cho nhận diện khuôn mặt'}
              </Text>
            </View>
            <MaterialCommunityIcons
              name={qualityInfo.isWeak ? 'alert-circle' : 'check-circle'}
              size={18}
              color={qualityInfo.color}
            />
          </View>
        </View>

        {/* Shift Card */}
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardLabel}>Ca làm việc hôm nay</Text>
            <View
              style={[
                styles.shiftTypeBadge,
                todayShift ? styles.shiftTypeRegular : styles.shiftTypeOt,
              ]}
            >
              <Text
                style={[
                  styles.shiftTypeText,
                  { color: todayShift ? '#0F766E' : '#B45309' },
                ]}
              >
                {todayShift ? 'Ca phân công' : 'OT đột xuất'}
              </Text>
            </View>
          </View>

          {scheduleLoading ? (
            <View style={styles.shiftLoadingRow}>
              <ActivityIndicator color={colors.primary} size="small" />
              <Text style={styles.shiftLoadingText}>Đang tải lịch ca...</Text>
            </View>
          ) : todayShift ? (
            <View style={styles.shiftActiveBox}>
              <View style={styles.shiftIconCircle}>
                <MaterialCommunityIcons name="clock-outline" size={20} color={colors.primary} />
              </View>
              <View style={styles.shiftInfoCol}>
                <Text style={styles.shiftName}>{todayShift.shift?.name || 'Ca làm việc'}</Text>
                <Text style={styles.shiftTime}>
                  {todayShift.shift?.startTime} – {todayShift.shift?.endTime}
                </Text>
              </View>
              <MaterialCommunityIcons name="check-decagram" size={20} color="#22C55E" />
            </View>
          ) : (
            <View style={styles.shiftEmptyBox}>
              <MaterialCommunityIcons name="calendar-clock-outline" size={22} color="#D97706" />
              <View style={styles.shiftInfoCol}>
                <Text style={styles.shiftEmptyTitle}>Không có ca phân công hôm nay</Text>
                <Text style={styles.shiftEmptySub}>
                  {isCheckOut
                    ? 'Bạn vẫn có thể xác nhận để kết thúc ca OT đột xuất.'
                    : 'Bạn vẫn có thể xác nhận để vào ca OT đột xuất.'}
                </Text>
              </View>
            </View>
          )}
        </View>
      </ScrollView>

      {/* Camera Verification Modal */}
      <Modal
        visible={isCameraVisible}
        animationType="fade"
        transparent={false}
        statusBarTranslucent
        navigationBarTranslucent
      >
        <AttendanceCamera
          photoUri={null}
          onCapture={onCapturePhoto}
          onClose={onCloseCamera}
          onSuccess={onCameraSuccess}
          title={cameraTitle}
          mode={mode}
        />
      </Modal>

      {/* Sticky Footer CTA */}
      {!isCameraVisible && (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}>
          <Pressable
            style={({ pressed }) => [
              styles.confirmBtn,
              { backgroundColor: ctaColor },
              loading && styles.confirmBtnDisabled,
              pressed && !loading && styles.confirmBtnPressed,
            ]}
            onPress={onConfirm}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <MaterialCommunityIcons
                  name="face-recognition"
                  size={20}
                  color="#FFFFFF"
                  style={{ marginRight: 8 }}
                />
                <Text style={styles.confirmBtnText}>{confirmLabel}</Text>
              </>
            )}
          </Pressable>
        </View>
      )}

      <NetworkQualityWarningModal
        visible={isWeakNetworkModalVisible}
        quality={qualityInfo}
        isRetesting={isPingChecking}
        onRetest={onRefreshPing}
        onProceed={onWeakNetworkProceed}
        onCancel={onWeakNetworkCancel}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.background,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: -0.2,
  },
  headerDate: {
    fontSize: 12,
    color: colors.textLight,
    marginTop: 1,
    textTransform: 'capitalize',
  },
  clockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  clockDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },
  clockText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    gap: 12,
  },
  mapCard: {
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  mapViewport: {
    height: 210,
    position: 'relative',
  },
  map: {
    width: '100%',
    height: '100%',
  },
  mapPlaceholder: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#EEF2F6',
    gap: 8,
  },
  mapPlaceholderText: {
    fontSize: 12.5,
    color: colors.textLight,
    fontWeight: '500',
  },
  gpsOverlayPill: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  gpsOverlayReady: {
    backgroundColor: 'rgba(240, 253, 244, 0.94)',
    borderColor: '#BBF7D0',
  },
  gpsOverlayPending: {
    backgroundColor: 'rgba(255, 251, 235, 0.94)',
    borderColor: '#FDE68A',
  },
  gpsDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    marginRight: 6,
  },
  gpsOverlayText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  refreshPillBtn: {
    position: 'absolute',
    bottom: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  refreshPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  cardLabel: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text,
  },
  connectionMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textLight,
  },
  networkStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#EDF2F7',
    gap: 10,
  },
  networkIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    justifyContent: 'center',
    alignItems: 'center',
  },
  networkTextCol: {
    flex: 1,
  },
  networkTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  networkSub: {
    fontSize: 11.5,
    color: colors.textLight,
    marginTop: 1,
  },
  shiftTypeBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  shiftTypeRegular: {
    backgroundColor: '#CCFBF1',
  },
  shiftTypeOt: {
    backgroundColor: '#FEF3C7',
  },
  shiftTypeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  shiftLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  shiftLoadingText: {
    fontSize: 13,
    color: colors.textLight,
  },
  shiftActiveBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 12,
  },
  shiftIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    justifyContent: 'center',
    alignItems: 'center',
  },
  shiftInfoCol: {
    flex: 1,
  },
  shiftName: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.text,
  },
  shiftTime: {
    fontSize: 12.5,
    color: colors.textLight,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  shiftEmptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FDE68A',
    gap: 10,
  },
  shiftEmptyTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#92400E',
  },
  shiftEmptySub: {
    fontSize: 12,
    color: '#B45309',
    marginTop: 2,
    lineHeight: 17,
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  confirmBtn: {
    flexDirection: 'row',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnPressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
  confirmBtnDisabled: {
    opacity: 0.65,
  },
  confirmBtnText: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  pressedSoft: {
    transform: [{ scale: 0.96 }],
    opacity: 0.85,
  },
});
