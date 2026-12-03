import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Image,
  Pressable,
  Animated,
  Vibration,
  ActivityIndicator,
  Platform,
  Easing,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';

import { useAppAlert } from '../../contexts/AlertContext';
import { uploadFile } from '../../api/uploads.api';
import { updateMyFace, validateFacePose } from '../../api/users.api';
import { LoadingState } from '../../components/LoadingState';
import { useAuth } from '../../providers/AuthProvider';
import type { FacePose } from '../../types/registration.types';
import { normalizeApiError } from '../../utils/api-error';
import {
  BiometricShutterButton,
  CameraPermissionGate,
  FaceScanStatus,
  FaceScanViewport,
  getFaceOvalGeometry,
} from '../attendance/components/FaceScanViewport';

const POSES: FacePose[] = ['FRONT', 'LEFT', 'RIGHT'];

const POSE_INFO: Record<
  FacePose,
  { title: string; subtitle: string; shortLabel: string; icon: string }
> = {
  FRONT: {
    title: 'Nhìn thẳng vào camera',
    subtitle: 'Giữ khuôn mặt ở chính giữa khung hình',
    shortLabel: 'Thẳng',
    icon: 'face-recognition',
  },
  LEFT: {
    title: 'Nghiêng mặt sang TRÁI',
    subtitle: 'Xoay nhẹ góc mặt 20° – 30° sang bên trái',
    shortLabel: 'Trái',
    icon: 'arrow-left-circle-outline',
  },
  RIGHT: {
    title: 'Nghiêng mặt sang PHẢI',
    subtitle: 'Xoay nhẹ góc mặt 20° – 30° sang bên phải',
    shortLabel: 'Phải',
    icon: 'arrow-right-circle-outline',
  },
};

export function EmployeeUpdateFaceScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { reloadProfile } = useAuth();
  const { showAlert } = useAppAlert();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);

  const [activePoseIndex, setActivePoseIndex] = useState<number>(0);
  const [capturedPhotos, setCapturedPhotos] = useState<
    Record<FacePose, { localUri: string; fileId?: string; imageUrl?: string } | null>
  >({
    FRONT: null,
    LEFT: null,
    RIGHT: null,
  });

  const [capturing, setCapturing] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [justCapturedPose, setJustCapturedPose] = useState<FacePose | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [lastAttemptPhoto, setLastAttemptPhoto] = useState<{ uri: string; pose: FacePose } | null>(null);

  const [step, setStep] = useState<'SCANNING' | 'UPLOADING' | 'COMPLETED'>('SCANNING');
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadStatusText, setUploadStatusText] = useState('Đang chuẩn bị dữ liệu...');

  const activePose: FacePose = POSES[activePoseIndex] ?? 'FRONT';

  const isUploadingRef = useRef(false);
  const successScale = useRef(new Animated.Value(0.85)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (step === 'UPLOADING') {
      spinAnim.setValue(0);
      const loop = Animated.loop(
        Animated.timing(spinAnim, {
          toValue: 1,
          duration: 1400,
          easing: Easing.linear,
          useNativeDriver: true,
        })
      );
      loop.start();
      return () => loop.stop();
    }
  }, [step, spinAnim]);

  const spinInterpolate = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const advanceOrUpload = useCallback(
    (nextCaptured: typeof capturedPhotos) => {
      setTimeout(() => {
        setJustCapturedPose(null);
        if (activePoseIndex < POSES.length - 1) {
          setActivePoseIndex(activePoseIndex + 1);
        } else if (POSES.every((p) => Boolean(nextCaptured[p]))) {
          void handleBatchUpload(nextCaptured);
        }
      }, 650);
    },
    [activePoseIndex]
  );

  const handleCapturePose = useCallback(
    async (pose: FacePose) => {
      if (capturing || isValidating || !cameraRef.current) return;
      setCapturing(true);
      setValidationError(null);

      try {
        const photo = await cameraRef.current.takePictureAsync({
          quality: 0.85,
          skipProcessing: false,
        });

        if (!photo?.uri) throw new Error('Không thể chụp được ảnh');

        setIsValidating(true);

        const compressed = await ImageManipulator.manipulateAsync(
          photo.uri,
          [{ resize: { width: 320 } }],
          { compress: 0.35, format: ImageManipulator.SaveFormat.JPEG }
        );

        const base64Data = await FileSystem.readAsStringAsync(compressed.uri, {
          encoding: 'base64',
        });

        const checkResult = await validateFacePose({
          imageBase64: base64Data,
          pose,
        });

        if (!checkResult.valid) {
          setLastAttemptPhoto({ uri: photo.uri, pose });
          setValidationError(
            checkResult.message ||
              'Khuôn mặt chưa khớp tư thế yêu cầu. Vui lòng căn chỉnh lại rồi chụp.'
          );
          setCapturing(false);
          setIsValidating(false);
          try {
            Vibration.vibrate([0, 80, 40, 80]);
          } catch {}
          return;
        }

        setLastAttemptPhoto(null);
        try {
          Vibration.vibrate([0, 50, 30, 50]);
        } catch {}

        const nextCaptured = {
          ...capturedPhotos,
          [pose]: { localUri: photo.uri },
        };
        setCapturedPhotos(nextCaptured);
        setJustCapturedPose(pose);
        setCapturing(false);
        setIsValidating(false);

        advanceOrUpload(nextCaptured);
      } catch (err: any) {
        setValidationError(
          err?.response?.data?.message ||
            err?.message ||
            'Lỗi kiểm tra ảnh, vui lòng thử lại.'
        );
        setCapturing(false);
        setIsValidating(false);
        try {
          Vibration.vibrate([0, 80, 40, 80]);
        } catch {}
      }
    },
    [capturing, isValidating, capturedPhotos, advanceOrUpload]
  );

  useEffect(() => {
    setValidationError(null);
    setLastAttemptPhoto(null);
    setJustCapturedPose(null);
  }, [activePoseIndex]);

  const acceptCurrentPhotoAnyway = () => {
    if (!lastAttemptPhoto) return;
    const { uri, pose } = lastAttemptPhoto;
    setValidationError(null);
    setLastAttemptPhoto(null);

    const nextCaptured = {
      ...capturedPhotos,
      [pose]: { localUri: uri },
    };
    setCapturedPhotos(nextCaptured);
    setJustCapturedPose(pose);

    try {
      Vibration.vibrate([0, 50, 30, 50]);
    } catch {}

    advanceOrUpload(nextCaptured);
  };

  const handleBatchUpload = async (photosMap: typeof capturedPhotos) => {
    if (isUploadingRef.current) return;
    isUploadingRef.current = true;
    setStep('UPLOADING');
    setUploadPercent(10);
    setUploadStatusText('Đang nén & mã hóa ảnh...');

    try {
      const uploadedPayload: Array<{ pose: FacePose; imageUrl: string; fileId?: string }> = [];

      let idx = 0;
      for (const p of POSES) {
        const item = photosMap[p];
        if (!item?.localUri) throw new Error(`Thiếu ảnh góc ${p}`);

        setUploadStatusText(`Đang đồng bộ góc ${POSE_INFO[p].shortLabel.toLowerCase()}...`);
        const result = await uploadFile({
          uri: item.localUri,
          name: `${p.toLowerCase()}-face.jpg`,
          mimeType: 'image/jpeg',
          purpose: 'FACE_REGISTRATION',
          onProgress: (pEvent) => {
            const basePct = 15 + Math.round((idx / POSES.length) * 60);
            const stepPct = Math.round((pEvent.percent / 100) * (60 / POSES.length));
            setUploadPercent(Math.min(basePct + stepPct, 78));
          },
        });

        uploadedPayload.push({
          pose: p,
          imageUrl: result.fileUrl,
          fileId: result.fileId,
        });
        idx++;
      }

      setUploadPercent(85);
      setUploadStatusText('Đang lưu dữ liệu sinh trắc học...');
      await updateMyFace({ faceImages: uploadedPayload });

      setUploadPercent(100);
      setUploadStatusText('Đăng ký hoàn tất!');
      await reloadProfile();

      try {
        Vibration.vibrate([0, 60, 40, 60]);
      } catch {}

      Animated.spring(successScale, {
        toValue: 1,
        friction: 7,
        tension: 90,
        useNativeDriver: true,
      }).start();

      isUploadingRef.current = false;
      setStep('COMPLETED');
    } catch (error: any) {
      isUploadingRef.current = false;
      showAlert('Lỗi tải lên', normalizeApiError(error).message);
      setStep('SCANNING');
    }
  };

  if (!permission) return <LoadingState label="Đang kiểm tra quyền camera..." />;

  if (!permission.granted) {
    return (
      <CameraPermissionGate
        description="Ứng dụng cần camera để quét 3 góc mặt phục vụ nhận diện chấm công an toàn."
        onRequest={() => void requestPermission()}
        onBack={() => router.back()}
      />
    );
  }

  const { ovalTop, ovalHeight } = getFaceOvalGeometry(insets.top, insets.bottom, 0.47);

  const scanStatus: FaceScanStatus = justCapturedPose
    ? 'success'
    : validationError
    ? 'error'
    : capturing || isValidating
    ? 'processing'
    : 'idle';

  return (
    <FaceScanViewport
      cameraRef={cameraRef}
      insetsTop={insets.top}
      insetsBottom={insets.bottom}
      ovalCenterRatio={0.47}
      status={scanStatus}
      centerOverlay={
        justCapturedPose ? (
          <View style={styles.capturedCenterBadge}>
            <Ionicons name="checkmark-circle" size={48} color="#4ADE80" />
            <Text style={styles.capturedCenterText}>
              Góc {POSE_INFO[justCapturedPose].shortLabel} hợp lệ
            </Text>
          </View>
        ) : undefined
      }
    >
      {/* Top Bar & Dark Floating Stepper */}
      <View
        style={[
          styles.topContainer,
          { paddingTop: insets.top + (Platform.OS === 'ios' ? 6 : 10) },
        ]}
        pointerEvents="box-none"
      >
        <View style={styles.topHeaderBar}>
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [styles.backBtn, pressed && styles.btnPressed]}
            hitSlop={12}
          >
            <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
          </Pressable>

          <Text style={styles.headerMainTitle}>Đăng ký khuôn mặt</Text>

          <View style={styles.stepBadgePill}>
            <Text style={styles.stepBadgeText}>{activePoseIndex + 1}/3</Text>
          </View>
        </View>

        {/* Dark Frosted Stepper */}
        <View style={styles.stepperCard}>
          {POSES.map((pose, index) => {
            const isDone = Boolean(capturedPhotos[pose]);
            const isActive = activePoseIndex === index;
            const photoItem = capturedPhotos[pose];

            return (
              <React.Fragment key={pose}>
                <Pressable
                  onPress={() => {
                    if (!capturing && !isValidating) {
                      setActivePoseIndex(index);
                    }
                  }}
                  style={styles.stepItem}
                >
                  <View
                    style={[
                      styles.stepThumbWrap,
                      isDone && styles.stepThumbDone,
                      isActive && !isDone && styles.stepThumbActive,
                    ]}
                  >
                    {photoItem?.localUri ? (
                      <Image source={{ uri: photoItem.localUri }} style={styles.stepThumbImg} />
                    ) : (
                      <MaterialCommunityIcons
                        name={POSE_INFO[pose].icon as any}
                        size={18}
                        color={isActive ? '#FFFFFF' : '#94A3B8'}
                      />
                    )}
                    {isDone && (
                      <View style={styles.stepDoneBadge}>
                        <Ionicons name="checkmark" size={10} color="#FFFFFF" />
                      </View>
                    )}
                  </View>
                  <Text
                    style={[
                      styles.stepLabelText,
                      isActive && styles.stepLabelActive,
                      isDone && styles.stepLabelDone,
                    ]}
                  >
                    {POSE_INFO[pose].shortLabel}
                  </Text>
                </Pressable>

                {index < POSES.length - 1 && (
                  <View
                    style={[
                      styles.stepConnector,
                      isDone && styles.stepConnectorDone,
                    ]}
                  />
                )}
              </React.Fragment>
            );
          })}
        </View>
      </View>

      {/* Bottom Guidance & Shutter */}
      <View
        style={[
          styles.bottomControlsArea,
          {
            top: ovalTop + ovalHeight + 18,
            paddingBottom: Math.max(insets.bottom, 20),
          },
        ]}
        pointerEvents="box-none"
      >
        {isValidating ? (
          <View style={styles.guidancePillProcessing}>
            <ActivityIndicator size="small" color="#38BDF8" style={{ marginRight: 10 }} />
            <Text style={styles.guidancePillProcessingText}>Đang đối soát góc mặt...</Text>
          </View>
        ) : validationError ? (
          <View style={styles.errorContainer}>
            <View style={styles.guidancePillError}>
              <MaterialCommunityIcons
                name="alert-circle"
                size={18}
                color="#FCA5A5"
                style={{ marginRight: 8, marginTop: 1 }}
              />
              <Text style={styles.guidancePillErrorText}>{validationError}</Text>
            </View>
            {lastAttemptPhoto && (
              <Pressable
                onPress={acceptCurrentPhotoAnyway}
                style={({ pressed }) => [styles.forceAcceptBtn, pressed && styles.btnPressed]}
              >
                <MaterialCommunityIcons
                  name="check-circle-outline"
                  size={16}
                  color="#4ADE80"
                  style={{ marginRight: 6 }}
                />
                <Text style={styles.forceAcceptBtnText}>Vẫn dùng ảnh vừa chụp</Text>
              </Pressable>
            )}
          </View>
        ) : (
          <View style={styles.guidanceCard}>
            <Text style={styles.guidanceTitle}>{POSE_INFO[activePose].title}</Text>
            <Text style={styles.guidanceSubtitle}>{POSE_INFO[activePose].subtitle}</Text>
          </View>
        )}

        <View style={styles.shutterCenterBox}>
          <BiometricShutterButton
            onPress={() => void handleCapturePose(activePose)}
            disabled={capturing || isValidating}
            loading={capturing || isValidating}
            accentColor={validationError ? '#F87171' : '#FFFFFF'}
          />
          <Text style={styles.autoScanHintText}>
            {isValidating
              ? 'Đang kiểm tra góc mặt...'
              : capturing
              ? 'Đang chụp ảnh...'
              : 'Căn mặt vào khung rồi chạm để chụp'}
          </Text>
        </View>
      </View>

      {/* Uploading Overlay */}
      {step === 'UPLOADING' && (
        <View style={styles.fullscreenModalBackdrop}>
          <View style={styles.uploadCard}>
            <View style={styles.modalIconRingWrapper}>
              <Animated.View
                style={[styles.modalSvgSpinner, { transform: [{ rotate: spinInterpolate }] }]}
              >
                <Svg width={76} height={76} viewBox="0 0 76 76">
                  <Circle cx={38} cy={38} r={34} stroke="#E2E8F0" strokeWidth={3.5} fill="none" />
                  <Circle
                    cx={38}
                    cy={38}
                    r={34}
                    stroke="#102739"
                    strokeWidth={3.5}
                    strokeLinecap="round"
                    strokeDasharray="135, 85"
                    fill="none"
                  />
                </Svg>
              </Animated.View>
              <MaterialCommunityIcons name="face-recognition" size={32} color="#102739" />
            </View>

            <Text style={styles.uploadModalTitle}>Đang đăng ký khuôn mặt</Text>
            <Text style={styles.uploadModalDesc}>{uploadStatusText}</Text>

            <View style={styles.uploadProgressTrack}>
              <View style={[styles.uploadProgressFill, { width: `${uploadPercent}%` }]} />
            </View>

            <View style={styles.uploadStatusRow}>
              <Text style={styles.uploadProcessingText}>Đồng bộ sinh trắc học</Text>
              <Text style={styles.uploadPercentNumber}>{uploadPercent}%</Text>
            </View>
          </View>
        </View>
      )}

      {/* Completed Overlay */}
      {step === 'COMPLETED' && (
        <View style={styles.fullscreenModalBackdrop}>
          <Animated.View style={[styles.successModalCard, { transform: [{ scale: successScale }] }]}>
            <View style={styles.successIconCircle}>
              <Ionicons name="checkmark" size={42} color="#16A34A" />
            </View>
            <Text style={styles.successModalTitle}>Đăng ký khuôn mặt thành công!</Text>
            <Text style={styles.successModalSubtitle}>
              Dữ liệu 3 góc khuôn mặt đã được xác thực và kích hoạt sẵn sàng để chấm công.
            </Text>
            <Pressable
              onPress={() => router.back()}
              style={({ pressed }) => [styles.doneBtn, pressed && styles.btnPressed]}
            >
              <Text style={styles.doneBtnText}>Hoàn tất</Text>
            </Pressable>
          </Animated.View>
        </View>
      )}
    </FaceScanViewport>
  );
}

const styles = StyleSheet.create({
  topContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
  },
  topHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerMainTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.2,
  },
  stepBadgePill: {
    backgroundColor: 'rgba(16, 39, 57, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  stepBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E2E8F0',
    fontVariant: ['tabular-nums'],
  },
  stepperCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(16, 39, 57, 0.86)',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  stepItem: {
    alignItems: 'center',
    gap: 5,
  },
  stepThumbWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepThumbActive: {
    backgroundColor: 'rgba(56, 189, 248, 0.22)',
    borderColor: '#38BDF8',
  },
  stepThumbDone: {
    borderColor: '#22C55E',
  },
  stepThumbImg: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  stepDoneBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#22C55E',
    borderWidth: 1.5,
    borderColor: '#102739',
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepLabelText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94A3B8',
  },
  stepLabelActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  stepLabelDone: {
    color: '#4ADE80',
  },
  stepConnector: {
    flex: 1,
    height: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    marginHorizontal: 8,
    marginBottom: 16,
    borderRadius: 1,
  },
  stepConnectorDone: {
    backgroundColor: '#22C55E',
  },
  capturedCenterBadge: {
    backgroundColor: 'rgba(7, 15, 24, 0.78)',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(74, 222, 128, 0.4)',
  },
  capturedCenterText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    marginTop: 6,
  },
  bottomControlsArea: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 0,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  guidanceCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(16, 39, 57, 0.86)',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    width: '100%',
    maxWidth: 360,
  },
  guidanceTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  guidanceSubtitle: {
    fontSize: 12.5,
    color: '#CBD5E1',
    textAlign: 'center',
    marginTop: 3,
  },
  guidancePillProcessing: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(16, 39, 57, 0.9)',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.4)',
  },
  guidancePillProcessingText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '600',
  },
  errorContainer: {
    alignItems: 'center',
    width: '100%',
    maxWidth: 360,
    gap: 8,
  },
  guidancePillError: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: 'rgba(127, 29, 29, 0.92)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.45)',
    width: '100%',
  },
  guidancePillErrorText: {
    color: '#FEF2F2',
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 18,
    flex: 1,
  },
  forceAcceptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(20, 83, 45, 0.9)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(74, 222, 128, 0.4)',
  },
  forceAcceptBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '600',
  },
  shutterCenterBox: {
    alignItems: 'center',
    gap: 8,
  },
  autoScanHintText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '500',
  },
  btnPressed: {
    transform: [{ scale: 0.96 }],
    opacity: 0.9,
  },
  fullscreenModalBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(7, 15, 24, 0.86)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  uploadCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 28,
    width: '100%',
    maxWidth: 330,
    alignItems: 'center',
  },
  modalIconRingWrapper: {
    width: 76,
    height: 76,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 18,
  },
  modalSvgSpinner: {
    position: 'absolute',
  },
  uploadModalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#102739',
    marginBottom: 6,
    textAlign: 'center',
  },
  uploadModalDesc: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 18,
  },
  uploadProgressTrack: {
    width: '100%',
    height: 8,
    backgroundColor: '#E2E8F0',
    borderRadius: 4,
    overflow: 'hidden',
    marginBottom: 10,
  },
  uploadProgressFill: {
    height: '100%',
    backgroundColor: '#102739',
    borderRadius: 4,
  },
  uploadStatusRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  uploadProcessingText: {
    fontSize: 12.5,
    color: '#64748B',
    fontWeight: '500',
  },
  uploadPercentNumber: {
    fontSize: 13,
    fontWeight: '700',
    color: '#102739',
    fontVariant: ['tabular-nums'],
  },
  successModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 28,
    width: '100%',
    maxWidth: 330,
    alignItems: 'center',
  },
  successIconCircle: {
    width: 74,
    height: 74,
    borderRadius: 37,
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
    marginBottom: 8,
  },
  successModalSubtitle: {
    fontSize: 13.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 22,
  },
  doneBtn: {
    backgroundColor: '#102739',
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 14,
    width: '100%',
    alignItems: 'center',
  },
  doneBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
