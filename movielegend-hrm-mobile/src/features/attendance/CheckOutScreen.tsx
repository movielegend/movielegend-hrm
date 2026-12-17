import { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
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

const LIVE_MIN_SHIFT_MINUTES = 4 * 60 + 50; // 290 phút (4 giờ 50 phút)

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

  const [isLiveModalVisible, setLiveModalVisible] = useState(false);
  const [earlyReason, setEarlyReason] = useState('');
  const [earlyReasonError, setEarlyReasonError] = useState<string | null>(null);
  const [workedMinutesSnapshot, setWorkedMinutesSnapshot] = useState<number | null>(null);
  const earlyReasonRef = useRef('');
  const isLiveDepartment = Boolean((currentAttendance as any)?.isLiveDepartment);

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

    const workedMinutes = getWorkedMinutes();

    const isLiveMinExempt = Boolean((currentAttendance as any)?.isLiveMinExempt);

    if (!isLiveMinExempt && isLiveDepartment && workedMinutes !== null && workedMinutes < LIVE_MIN_SHIFT_MINUTES) {
      setWorkedMinutesSnapshot(workedMinutes);
      setEarlyReasonError(null);
      setLiveModalVisible(true);
      return;
    }

    earlyReasonRef.current = '';
    setCameraVisible(true);
  };

  const closeLiveModal = () => {
    Keyboard.dismiss();
    setEarlyReasonError(null);
    setLiveModalVisible(false);
  };

  const handleSubmitLiveCheckoutForm = () => {
    const trimmed = earlyReason.trim();
    if (!trimmed) {
      setEarlyReasonError('Vui lòng nhập lý do ra ca sớm trước khi check-out.');
      return;
    }
    Keyboard.dismiss();
    earlyReasonRef.current = trimmed;
    setEarlyReasonError(null);
    setLiveModalVisible(false);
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
        setEarlyReasonError('Vui lòng nhập lý do ra ca sớm trước khi check-out.');
        setLiveModalVisible(true);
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
        confirmAccentColor={isLiveDepartment ? '#102739' : undefined}
        hideClockPill={isLiveDepartment}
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

      {/* Modal nhập lý do ra ca sớm cho phòng Live (< 4h50p) */}
      <Modal
        visible={isLiveModalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeLiveModal}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalKav}
        >
          <Pressable style={styles.modalBackdrop} onPress={closeLiveModal}>
            <Pressable style={styles.modalCard} onPress={Keyboard.dismiss}>
              <Pressable
                style={styles.modalCloseBtn}
                hitSlop={10}
                onPress={closeLiveModal}
              >
                <MaterialCommunityIcons name="close" size={20} color="#64748B" />
              </Pressable>

              <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <View style={[styles.modalIconWrap, { backgroundColor: '#FEF3C7' }]}>
                  <MaterialCommunityIcons name="clock-alert-outline" size={28} color="#D97706" />
                </View>
                <Text style={styles.modalTitle}>Ra ca sớm</Text>
                <Text style={styles.modalDesc}>
                  Ca phòng Live yêu cầu tối thiểu 4 giờ 50 phút.
                  {workedMinutesSnapshot !== null ? (
                    <>
                      {' '}
                      Hiện tại bạn mới làm được{' '}
                      <Text style={{ fontWeight: '700', color: '#B45309' }}>
                        {formatWorkedDuration(workedMinutesSnapshot)}
                      </Text>
                      .
                    </>
                  ) : null}{' '}
                  Vui lòng nhập lý do ra ca sớm để tiếp tục xác thực khuôn mặt.
                </Text>

                <Text style={styles.fieldLabel}>Lý do ra ca sớm *</Text>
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
                />
                {earlyReasonError && <Text style={styles.errorText}>{earlyReasonError}</Text>}

                <View style={styles.modalActions}>
                  <Pressable
                    style={({ pressed }) => [styles.cancelBtn, pressed && styles.btnPressed]}
                    onPress={closeLiveModal}
                  >
                    <Text style={styles.cancelBtnText}>Hủy</Text>
                  </Pressable>

                  <Pressable
                    style={({ pressed }) => [
                      styles.submitBtn,
                      { backgroundColor: '#102739' },
                      pressed && styles.btnPressed,
                    ]}
                    onPress={handleSubmitLiveCheckoutForm}
                  >
                    <Text style={styles.submitBtnText}>Xác thực khuôn mặt</Text>
                  </Pressable>
                </View>
              </ScrollView>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  modalKav: {
    flex: 1,
  },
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
    padding: 20,
    width: '100%',
    maxWidth: 400,
    maxHeight: '85%',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    position: 'relative',
  },
  modalCloseBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    zIndex: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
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
