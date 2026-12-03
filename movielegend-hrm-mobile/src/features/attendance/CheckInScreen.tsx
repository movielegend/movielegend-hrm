import { useEffect, useState, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as ImageManipulator from 'expo-image-manipulator';
import { useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';

import { CustomAlert } from '../../components/CustomAlert';
import { checkIn, getAttendanceHistory } from '../../api/attendance.api';
import { queryKeys } from '../../constants/queryKeys';
import { useMySchedule } from '../../hooks/useShifts';
import { useNetworkQuality } from '../../hooks/useNetworkQuality';
import { useAuth } from '../../providers/AuthProvider';
import { useCurrentAttendance } from '../../hooks/useAttendance';
import { AttendanceCheckpointView } from './components/AttendanceCheckpointView';

export function CheckInScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { data: schedule, isLoading: scheduleLoading } = useMySchedule();
  const { data: currentAttendance } = useCurrentAttendance();

  const isPreviousDayForgottenShift = useMemo(() => {
    if (currentAttendance?.state !== 'CHECKED_IN' || !currentAttendance?.attendance) return false;
    const todayStr = new Date().toISOString().substring(0, 10);
    const workDateStr = currentAttendance.attendance.workDate
      ? new Date(currentAttendance.attendance.workDate).toISOString().substring(0, 10)
      : null;
    return Boolean(workDateStr && workDateStr < todayStr);
  }, [currentAttendance]);

  const isCheckedInToday = currentAttendance?.state === 'CHECKED_IN' && !isPreviousDayForgottenShift;

  const checkOutRoute = useMemo(() => {
    if (user?.roles?.includes('HR')) return '/hr/attendance/check-out';
    if (user?.roles?.includes('LEADER') || (user as any)?.isDepartmentLeader) {
      return '/leader/attendance/check-out';
    }
    return '/employee/attendance/check-out';
  }, [user]);

  const { qualityInfo, isChecking: isPingChecking, measurePing } = useNetworkQuality();
  const [isWeakNetworkModalVisible, setWeakNetworkModalVisible] = useState(false);

  const todayStr = new Date().toISOString().substring(0, 10);
  const todayShift = schedule?.find(
    (s) => new Date(s.workDate).toISOString().substring(0, 10) === todayStr
  );

  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [isCameraVisible, setCameraVisible] = useState(false);
  const [isRefreshingLocation, setIsRefreshingLocation] = useState(false);

  const fetchLocation = async (showFeedback = false) => {
    setIsRefreshingLocation(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationError('Ứng dụng cần quyền truy cập vị trí để chấm công.');
        if (showFeedback) {
          Toast.show({ type: 'error', text1: 'Lỗi', text2: 'Chưa cấp quyền vị trí' });
        }
        return;
      }

      const lastLoc = await Location.getLastKnownPositionAsync();
      if (lastLoc) setLocation(lastLoc);

      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setLocation(loc);
      setLocationError(null);
      if (showFeedback) {
        Toast.show({ type: 'success', text1: 'Thành công', text2: 'Đã làm mới vị trí hiện tại' });
      }
    } catch {
      setLocationError('Không thể lấy vị trí hiện tại. Vui lòng bật GPS.');
      if (showFeedback) {
        Toast.show({ type: 'error', text1: 'Lỗi', text2: 'Không thể lấy vị trí' });
      }
    } finally {
      setIsRefreshingLocation(false);
    }
  };

  useEffect(() => {
    void fetchLocation(false);
  }, []);

  const handleConfirm = () => {
    if (isCheckedInToday) {
      router.replace(checkOutRoute as any);
      return;
    }

    if (!location) {
      CustomAlert.alert('Chưa có vị trí', 'Vui lòng đợi ứng dụng lấy tọa độ GPS chính xác.');
      return;
    }

    setCameraVisible(true);
  };

  const handleCaptureAndSubmit = async (photoUri: string) => {
    if (!location) return;

    setLoading(true);
    try {
      if (!photoUri) throw new Error('Không thể chụp ảnh xác thực');

      const compressedImage = await ImageManipulator.manipulateAsync(
        photoUri,
        [{ resize: { width: 480 } }],
        { compress: 0.55, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );

      const base64Data = compressedImage.base64;
      if (!base64Data) throw new Error('Không thể mã hóa ảnh xác thực');

      await checkIn({
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        photoBase64: base64Data,
        workDate: new Date().toISOString().substring(0, 10),
      });

      void queryClient.invalidateQueries({ queryKey: queryKeys.attendanceCurrent() });
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (e: any) {
      const isAlreadyCheckedIn =
        e?.code === 'ALREADY_CHECKED_IN' ||
        e?.response?.data?.code === 'ALREADY_CHECKED_IN' ||
        (typeof e?.message === 'string' && e.message.toLowerCase().includes('chưa check-out')) ||
        (typeof e?.response?.data?.message === 'string' &&
          e.response.data.message.toLowerCase().includes('chưa check-out'));

      if (isAlreadyCheckedIn) {
        setCameraVisible(false);
        CustomAlert.alert(
          'Đang trong ca làm việc',
          'Bạn đang có một ca/lượt làm việc chưa check-out. Vui lòng check-out ca trước rồi mới vào ca mới!',
          [
            { text: 'Đóng', style: 'cancel' },
            {
              text: 'Ra ca ngay',
              onPress: () => router.replace(checkOutRoute as any),
            },
          ]
        );
        return;
      }

      const isTimeout =
        e.code === 'ECONNABORTED' ||
        (e.message && e.message.toLowerCase().includes('timeout'));
      if (isTimeout) {
        try {
          const history = await getAttendanceHistory({ limit: 1 });
          const today = new Date().toISOString().substring(0, 10);
          const records = history.items ?? (history as any).data ?? [];
          const hasTodayCheckin = records.some(
            (r: any) => new Date(r.workDate).toISOString().substring(0, 10) === today && !!r.checkInAt
          );
          if (hasTodayCheckin) return;
        } catch {
          // ignore verification error
        }
      }
      throw e;
    } finally {
      setLoading(false);
    }
  };

  const banner = isCheckedInToday ? (
    <Pressable
      style={styles.infoBanner}
      onPress={() => router.replace(checkOutRoute as any)}
    >
      <MaterialCommunityIcons name="information" size={19} color="#2563EB" />
      <Text style={styles.infoBannerText}>
        Bạn đang trong ca làm việc chưa check-out. Chạm để chuyển sang Ra ca.
      </Text>
      <MaterialCommunityIcons name="chevron-right" size={19} color="#2563EB" />
    </Pressable>
  ) : isPreviousDayForgottenShift ? (
    <View style={styles.warnBanner}>
      <MaterialCommunityIcons name="alert-circle-outline" size={19} color="#D97706" />
      <Text style={styles.warnBannerText}>
        Bạn có ca hôm trước chưa check-out. Hệ thống sẽ tự động đóng ca cũ và mở ca mới hôm nay.
      </Text>
    </View>
  ) : null;

  return (
    <AttendanceCheckpointView
      mode="in"
      title="Vào ca"
      cameraTitle="Xác thực khuôn mặt vào ca"
      confirmLabel={isCheckedInToday ? 'Chuyển sang Ra ca' : 'Xác nhận vào ca'}
      confirmAccentColor={isCheckedInToday ? '#E11D48' : undefined}
      onBack={() => router.back()}
      banner={banner}
      location={location}
      locationError={locationError}
      isRefreshingLocation={isRefreshingLocation}
      onRefreshLocation={() => void fetchLocation(true)}
      qualityInfo={qualityInfo}
      isPingChecking={isPingChecking}
      onRefreshPing={measurePing}
      scheduleLoading={scheduleLoading}
      todayShift={todayShift}
      loading={loading}
      onConfirm={handleConfirm}
      isCameraVisible={isCameraVisible}
      onCloseCamera={() => setCameraVisible(false)}
      onCapturePhoto={handleCaptureAndSubmit}
      onCameraSuccess={() => {
        setCameraVisible(false);
        router.back();
      }}
      isWeakNetworkModalVisible={isWeakNetworkModalVisible}
      onWeakNetworkProceed={() => {
        setWeakNetworkModalVisible(false);
        setCameraVisible(true);
      }}
      onWeakNetworkCancel={() => setWeakNetworkModalVisible(false)}
    />
  );
}

const styles = StyleSheet.create({
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  infoBannerText: {
    flex: 1,
    fontSize: 12.5,
    color: '#1E40AF',
    fontWeight: '600',
    lineHeight: 18,
  },
  warnBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  warnBannerText: {
    flex: 1,
    fontSize: 12.5,
    color: '#92400E',
    fontWeight: '500',
    lineHeight: 18,
  },
});
