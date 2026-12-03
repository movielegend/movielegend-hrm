import { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as ImageManipulator from 'expo-image-manipulator';
import { useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';

import { CustomAlert } from '../../components/CustomAlert';
import { checkOut, getAttendanceHistory } from '../../api/attendance.api';
import { queryKeys } from '../../constants/queryKeys';
import { useMySchedule } from '../../hooks/useShifts';
import { useCurrentAttendance } from '../../hooks/useAttendance';
import { useNetworkQuality } from '../../hooks/useNetworkQuality';
import { colors } from '../../theme/colors';
import { AttendanceCheckpointView } from './components/AttendanceCheckpointView';

const LIVE_MIN_SHIFT_MINUTES = 4 * 60 + 55; // 295 phút (4 giờ 55 phút)

function formatWorkedDuration(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours <= 0) return `${mins} phút`;
  return `${hours} giờ ${mins} phút`;
}

export function CheckOutScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: schedule, isLoading: scheduleLoading } = useMySchedule();
  const { data: currentAttendance } = useCurrentAttendance();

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

  const [isEarlyReasonModalVisible, setEarlyReasonModalVisible] = useState(false);
  const [earlyReason, setEarlyReason] = useState('');
  const [earlyReasonError, setEarlyReasonError] = useState<string | null>(null);
  const [workedMinutesSnapshot, setWorkedMinutesSnapshot] = useState<number | null>(null);
  const earlyReasonRef = useRef('');

  const fetchLocation = async (showFeedback = false) => {
    setIsRefreshingLocation(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationError('Cần cấp quyền vị trí để chấm công.');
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

  const getWorkedMinutes = (): number | null => {
    const checkInAt = currentAttendance?.attendance?.checkInAt;
    if (!checkInAt) return null;
    return Math.max(0, Math.floor((Date.now() - new Date(checkInAt).getTime()) / 60_000));
  };

  const handleConfirm = () => {
    if (locationError || !location) {
      CustomAlert.alert('Lỗi', locationError || 'Đang lấy vị trí, vui lòng chờ...');
      return;
    }

    const isLiveDepartment = Boolean((currentAttendance as any)?.isLiveDepartment);
    const workedMinutes = getWorkedMinutes();

    if (isLiveDepartment && workedMinutes !== null && workedMinutes < LIVE_MIN_SHIFT_MINUTES) {
      setWorkedMinutesSnapshot(workedMinutes);
      setEarlyReasonError(null);
      setEarlyReasonModalVisible(true);
      return;
    }

    earlyReasonRef.current = '';
    setCameraVisible(true);
  };

  const handleSubmitEarlyReason = () => {
    const trimmed = earlyReason.trim();
    if (!trimmed) {
      setEarlyReasonError('Vui lòng nhập lý do ra ca sớm trước khi check-out.');
      return;
    }
    earlyReasonRef.current = trimmed;
    setEarlyReasonError(null);
    setEarlyReasonModalVisible(false);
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

      await checkOut({
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        photoBase64: base64Data,
        ...(earlyReasonRef.current ? { earlyCheckoutReason: earlyReasonRef.current } : {}),
      });

      void queryClient.invalidateQueries({ queryKey: queryKeys.attendanceCurrent() });
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (e: any) {
      const errorCode = e?.code || e?.response?.data?.code || e?.response?.data?.error?.code;
      if (errorCode === 'EARLY_CHECKOUT_REASON_REQUIRED') {
        setCameraVisible(false);
        setWorkedMinutesSnapshot(getWorkedMinutes());
        setEarlyReasonError(null);
        setEarlyReasonModalVisible(true);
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
          const hasTodayCheckout = records.some(
            (r: any) => new Date(r.workDate).toISOString().substring(0, 10) === today && !!r.checkOutAt
          );
          if (hasTodayCheckout) return;
        } catch {
          // ignore verification error
        }
      }
      throw e;
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <AttendanceCheckpointView
        mode="out"
        title="Ra ca"
        cameraTitle="Xác thực khuôn mặt ra ca"
        confirmLabel="Xác nhận ra ca"
        onBack={() => router.back()}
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

      {/* Early Checkout Reason Modal (Phòng Live < 4h55p) */}
      <Modal
        visible={isEarlyReasonModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setEarlyReasonModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalIconWrap}>
              <MaterialCommunityIcons name="clock-alert-outline" size={28} color="#D97706" />
            </View>

            <Text style={styles.modalTitle}>Nhập lý do ra ca sớm</Text>
            <Text style={styles.modalDesc}>
              Ca phòng Live yêu cầu tối thiểu 4 giờ 55 phút.
              {workedMinutesSnapshot !== null
                ? ` Hiện tại bạn mới làm được ${formatWorkedDuration(workedMinutesSnapshot)}.`
                : ' Bạn chưa làm đủ thời gian quy định.'}
            </Text>

            <TextInput
              style={[styles.reasonInput, earlyReasonError && styles.reasonInputError]}
              placeholder="Nhập lý do ra ca sớm..."
              placeholderTextColor="#94A3B8"
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              value={earlyReason}
              onChangeText={(text) => {
                setEarlyReason(text);
                if (earlyReasonError && text.trim()) setEarlyReasonError(null);
              }}
              autoFocus
            />

            {earlyReasonError && (
              <Text style={styles.errorText}>{earlyReasonError}</Text>
            )}

            <View style={styles.modalActions}>
              <Pressable
                style={({ pressed }) => [styles.cancelBtn, pressed && styles.btnPressed]}
                onPress={() => setEarlyReasonModalVisible(false)}
              >
                <Text style={styles.cancelBtnText}>Hủy</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [styles.submitBtn, pressed && styles.btnPressed]}
                onPress={handleSubmitEarlyReason}
              >
                <Text style={styles.submitBtnText}>Tiếp tục ra ca</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(7, 15, 24, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 22,
    width: '100%',
    maxWidth: 380,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#FEF3C7',
    justifyContent: 'center',
    alignItems: 'center',
    alignSelf: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
    marginBottom: 6,
  },
  modalDesc: {
    fontSize: 13.5,
    color: colors.textLight,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 16,
  },
  reasonInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
    minHeight: 88,
    fontSize: 14,
    color: colors.text,
  },
  reasonInputError: {
    borderColor: '#EF4444',
    backgroundColor: '#FEF2F2',
  },
  errorText: {
    fontSize: 12.5,
    color: '#DC2626',
    fontWeight: '600',
    marginTop: 6,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#475569',
  },
  submitBtn: {
    flex: 1.4,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#BE123C',
    alignItems: 'center',
  },
  submitBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnPressed: {
    transform: [{ scale: 0.97 }],
    opacity: 0.9,
  },
});
