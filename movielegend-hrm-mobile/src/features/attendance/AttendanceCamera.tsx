import React, { useRef, useState, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ActivityIndicator,
  Pressable,
  Platform,
  Animated,
  Vibration,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { colors } from '../../theme/colors';
import {
  BiometricShutterButton,
  CameraPermissionGate,
  FaceScanStatus,
  FaceScanViewport,
} from './components/FaceScanViewport';

interface AttendanceCameraProps {
  photoUri: string | null;
  onCapture: (uri: string) => Promise<void> | void;
  onClose?: () => void;
  onSuccess?: () => void;
  title?: string;
  mode?: 'in' | 'out';
}

export function AttendanceCamera({
  onCapture,
  onClose,
  onSuccess,
  title = 'Xác thực khuôn mặt',
  mode = 'in',
}: AttendanceCameraProps) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);

  const [capturing, setCapturing] = useState(false);
  const [verifiedSuccess, setVerifiedSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const successScale = useRef(new Animated.Value(0.85)).current;

  const handleCapture = useCallback(async () => {
    if (capturing || verifiedSuccess || !cameraRef.current) return;
    setCapturing(true);
    setError(null);

    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.6,
        skipProcessing: true,
      });

      if (!photo?.uri) throw new Error('Không thể chụp được ảnh từ camera');

      try {
        Vibration.vibrate(40);
      } catch {}

      await onCapture(photo.uri);

      setVerifiedSuccess(true);
      try {
        Vibration.vibrate([0, 60, 40, 60]);
      } catch {}

      Animated.spring(successScale, {
        toValue: 1,
        friction: 7,
        tension: 90,
        useNativeDriver: true,
      }).start();

      setTimeout(() => {
        if (onSuccess) {
          onSuccess();
        } else {
          onClose?.();
        }
      }, 220);
    } catch (e: any) {
      const errorMsg =
        e?.response?.data?.message ||
        e?.response?.data?.error?.message ||
        e?.message ||
        'Khuôn mặt chưa khớp. Vui lòng căn chỉnh lại!';
      setError(errorMsg);
      setCapturing(false);
      setVerifiedSuccess(false);

      try {
        Vibration.vibrate([0, 80, 40, 80]);
      } catch {}
    }
  }, [capturing, verifiedSuccess, onCapture, onSuccess, onClose, successScale]);

  if (!permission) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <CameraPermissionGate
        description="Ứng dụng cần camera để nhận diện khuôn mặt và chấm công an toàn."
        onRequest={() => void requestPermission()}
        onBack={onClose}
        backLabel="Hủy bỏ"
      />
    );
  }

  const scanStatus: FaceScanStatus = verifiedSuccess
    ? 'success'
    : error
    ? 'error'
    : capturing
    ? 'processing'
    : 'idle';

  const isCheckOut = mode === 'out';

  return (
    <FaceScanViewport
      cameraRef={cameraRef}
      insetsTop={insets.top}
      insetsBottom={insets.bottom}
      ovalCenterRatio={0.41}
      status={scanStatus}
      centerOverlay={
        <View style={styles.filterOverlayClip} pointerEvents="none">
          <LinearGradient
            colors={['rgba(255, 245, 242, 0.18)', 'rgba(255, 232, 228, 0.10)']}
            start={{ x: 0.2, y: 0 }}
            end={{ x: 0.8, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.filterRingGlow} />
        </View>
      }
    >
      {/* Top Header Scrim */}
      <LinearGradient
        colors={['rgba(7, 15, 24, 0.92)', 'rgba(7, 15, 24, 0.55)', 'transparent']}
        style={[styles.topScrim, { paddingTop: insets.top + (Platform.OS === 'ios' ? 10 : 14) }]}
        pointerEvents="box-none"
      >
        <View style={styles.topHeaderRow}>
          <View style={styles.topTitleBox}>
            <View
              style={[
                styles.modePill,
                isCheckOut ? styles.modePillOut : styles.modePillIn,
              ]}
            >
              <View
                style={[
                  styles.modeDot,
                  { backgroundColor: isCheckOut ? '#FB7185' : '#4ADE80' },
                ]}
              />
              <Text style={styles.modePillText}>
                {isCheckOut ? 'Chấm công ra ca' : 'Chấm công vào ca'}
              </Text>
            </View>
            <Text style={styles.topHeaderTitle}>{title}</Text>
            <Text style={styles.topHeaderSubtitle}>
              {capturing
                ? 'Đang đối soát sinh trắc học...'
                : 'Giữ khuôn mặt ngay ngắn trong khung hình'}
            </Text>
          </View>

          {onClose && (
            <Pressable
              style={({ pressed }) => [styles.closeBtn, pressed && styles.closeBtnPressed]}
              onPress={onClose}
              disabled={capturing || verifiedSuccess}
              hitSlop={12}
            >
              <MaterialCommunityIcons name="close" size={20} color="#FFFFFF" />
            </Pressable>
          )}
        </View>
      </LinearGradient>

      {/* Bottom Controls */}
      <View
        style={[
          styles.bottomControlsWrap,
          { paddingBottom: Math.max(insets.bottom, 24) },
        ]}
        pointerEvents="box-none"
      >
        {verifiedSuccess ? (
          <View style={styles.statusPillSuccess}>
            <MaterialCommunityIcons name="check-circle" size={20} color="#4ADE80" style={{ marginRight: 8 }} />
            <Text style={styles.statusPillSuccessText}>Xác thực khuôn mặt thành công!</Text>
          </View>
        ) : error ? (
          <View style={styles.statusCardError}>
            <MaterialCommunityIcons
              name="alert-circle"
              size={20}
              color="#FCA5A5"
              style={{ marginRight: 10, marginTop: 1 }}
            />
            <Text style={styles.statusCardErrorText}>{error}</Text>
          </View>
        ) : (
          <View style={styles.hintPill}>
            <MaterialCommunityIcons
              name={capturing ? 'face-recognition' : 'white-balance-sunny'}
              size={16}
              color={capturing ? '#38BDF8' : '#CBD5E1'}
              style={{ marginRight: 8 }}
            />
            <Text style={styles.hintText}>
              {capturing
                ? 'Đang phân tích khuôn mặt...'
                : 'Đảm bảo đủ ánh sáng, không đeo khẩu trang'}
            </Text>
          </View>
        )}

        <BiometricShutterButton
          onPress={() => void handleCapture()}
          disabled={verifiedSuccess}
          loading={capturing}
          accentColor={error ? '#F87171' : '#FFFFFF'}
        />
      </View>

      {/* Success Confirmation Overlay */}
      {verifiedSuccess && (
        <View style={styles.successModalBackdrop}>
          <Animated.View style={[styles.successModalCard, { transform: [{ scale: successScale }] }]}>
            <View style={styles.successIconRing}>
              <MaterialCommunityIcons name="check" size={38} color="#16A34A" />
            </View>
            <Text style={styles.successModalTitle}>
              {isCheckOut ? 'Ra ca thành công!' : 'Vào ca thành công!'}
            </Text>
            <Text style={styles.successModalSub}>
              Dữ liệu khuôn mặt và vị trí đã được ghi nhận.
            </Text>
          </Animated.View>
        </View>
      )}
    </FaceScanViewport>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    backgroundColor: '#070F18',
    justifyContent: 'center',
    alignItems: 'center',
  },
  topScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    paddingBottom: 32,
  },
  topHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  topTitleBox: {
    flex: 1,
    marginRight: 12,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 8,
    borderWidth: 1,
  },
  modePillIn: {
    backgroundColor: 'rgba(34, 197, 94, 0.16)',
    borderColor: 'rgba(74, 222, 128, 0.35)',
  },
  modePillOut: {
    backgroundColor: 'rgba(225, 29, 72, 0.18)',
    borderColor: 'rgba(251, 113, 133, 0.35)',
  },
  modeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
  },
  modePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#F8FAFC',
    letterSpacing: 0.2,
  },
  topHeaderTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.3,
  },
  topHeaderSubtitle: {
    fontSize: 13,
    color: 'rgba(226, 232, 240, 0.85)',
    marginTop: 4,
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeBtnPressed: {
    transform: [{ scale: 0.92 }],
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  bottomControlsWrap: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 0,
    alignItems: 'center',
    gap: 18,
  },
  hintPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(16, 39, 57, 0.84)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  hintText: {
    color: '#E2E8F0',
    fontSize: 13,
    fontWeight: '500',
  },
  statusPillSuccess: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(20, 83, 45, 0.92)',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(74, 222, 128, 0.4)',
  },
  statusPillSuccessText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  statusCardError: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: 'rgba(127, 29, 29, 0.92)',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.45)',
    width: '100%',
    maxWidth: 380,
  },
  statusCardErrorText: {
    color: '#FEF2F2',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 19,
    flex: 1,
  },
  successModalBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(7, 15, 24, 0.82)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  successModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 28,
    alignItems: 'center',
    width: '100%',
    maxWidth: 310,
  },
  successIconRing: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#DCFCE7',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  successModalTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: '#102739',
    textAlign: 'center',
    marginBottom: 6,
  },
  successModalSub: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 19,
  },
  filterOverlayClip: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 999,
    overflow: 'hidden',
  },
  filterRingGlow: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 999,
    borderWidth: 5,
    borderColor: 'rgba(255, 248, 246, 0.48)',
  },
});
