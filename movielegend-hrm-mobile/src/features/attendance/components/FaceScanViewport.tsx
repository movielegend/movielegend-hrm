import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { CameraView } from 'expo-camera';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, Mask, Rect } from 'react-native-svg';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

export const FACE_OVAL_WIDTH = Math.min(SCREEN_WIDTH * 0.72, 272);
export const FACE_OVAL_HEIGHT = Math.round(FACE_OVAL_WIDTH * 1.32);
export const FACE_OVAL_RADIUS = FACE_OVAL_WIDTH / 2;

export type FaceScanStatus = 'idle' | 'processing' | 'success' | 'error';

interface FaceScanViewportProps {
  cameraRef: React.RefObject<CameraView | null>;
  onCameraReady?: () => void;
  ovalCenterRatio?: number;
  insetsTop: number;
  insetsBottom: number;
  status: FaceScanStatus;
  centerOverlay?: React.ReactNode;
  children?: React.ReactNode;
}

const STATUS_RING_COLOR: Record<FaceScanStatus, string> = {
  idle: 'rgba(255, 255, 255, 0.78)',
  processing: '#38BDF8',
  success: '#22C55E',
  error: '#EF4444',
};

/**
 * Shared fullscreen biometric face-scan viewport with dark vignette cutout,
 * single-layer precision guide frame, corner brackets, and animated scan beam.
 */
export function FaceScanViewport({
  cameraRef,
  onCameraReady,
  ovalCenterRatio = 0.43,
  insetsTop,
  insetsBottom,
  status,
  centerOverlay,
  children,
}: FaceScanViewportProps) {
  const availableHeight = SCREEN_HEIGHT - insetsTop - insetsBottom;
  const ovalCenterY = insetsTop + availableHeight * ovalCenterRatio;
  const ovalTop = Math.round(ovalCenterY - FACE_OVAL_HEIGHT / 2);
  const ovalLeft = Math.round((SCREEN_WIDTH - FACE_OVAL_WIDTH) / 2);

  const scanBeamAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (status === 'processing') {
      scanBeamAnim.setValue(0);
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(scanBeamAnim, {
            toValue: 1,
            duration: 1100,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(scanBeamAnim, {
            toValue: 0,
            duration: 1100,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
        ])
      );
      loop.start();
      return () => loop.stop();
    }
    scanBeamAnim.setValue(0);
  }, [status, scanBeamAnim]);

  const beamTranslateY = scanBeamAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [28, FACE_OVAL_HEIGHT - 36],
  });

  const ringColor = STATUS_RING_COLOR[status];

  return (
    <View style={styles.container}>
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing="front"
        mirror
        onCameraReady={onCameraReady}
      />

      {/* Dark Vignette Cutout */}
      <Svg
        width={SCREEN_WIDTH}
        height={SCREEN_HEIGHT}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      >
        <Defs>
          <Mask id="biometricOvalMask">
            <Rect width={SCREEN_WIDTH} height={SCREEN_HEIGHT} fill="#FFFFFF" />
            <Rect
              x={ovalLeft}
              y={ovalTop}
              width={FACE_OVAL_WIDTH}
              height={FACE_OVAL_HEIGHT}
              rx={FACE_OVAL_RADIUS}
              ry={FACE_OVAL_RADIUS}
              fill="#000000"
            />
          </Mask>
        </Defs>
        <Rect
          width={SCREEN_WIDTH}
          height={SCREEN_HEIGHT}
          fill="rgba(7, 15, 24, 0.72)"
          mask="url(#biometricOvalMask)"
        />
      </Svg>

      {/* Precision Oval Guide + Corner Brackets */}
      <View
        style={[
          styles.ovalFrame,
          {
            left: ovalLeft,
            top: ovalTop,
            width: FACE_OVAL_WIDTH,
            height: FACE_OVAL_HEIGHT,
            borderRadius: FACE_OVAL_RADIUS,
            borderColor: status === 'idle' ? 'rgba(255, 255, 255, 0.28)' : ringColor,
          },
        ]}
        pointerEvents="none"
      >
        <View style={[styles.cornerBracket, styles.bracketTL, { borderColor: ringColor }]} />
        <View style={[styles.cornerBracket, styles.bracketTR, { borderColor: ringColor }]} />
        <View style={[styles.cornerBracket, styles.bracketBL, { borderColor: ringColor }]} />
        <View style={[styles.cornerBracket, styles.bracketBR, { borderColor: ringColor }]} />

        {status === 'processing' && (
          <Animated.View
            style={[
              styles.scanBeamWrapper,
              { transform: [{ translateY: beamTranslateY }] },
            ]}
          >
            <LinearGradient
              colors={['transparent', 'rgba(56, 189, 248, 0.85)', 'transparent']}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={styles.scanBeamLine}
            />
          </Animated.View>
        )}

        {centerOverlay}
      </View>

      {children}
    </View>
  );
}

interface CameraPermissionGateProps {
  description: string;
  onRequest: () => void;
  onBack?: () => void;
  backLabel?: string;
}

export function CameraPermissionGate({
  description,
  onRequest,
  onBack,
  backLabel = 'Quay lại',
}: CameraPermissionGateProps) {
  return (
    <View style={styles.permissionContainer}>
      <View style={styles.permissionCard}>
        <View style={styles.permissionIconBadge}>
          <MaterialCommunityIcons name="camera-off-outline" size={32} color="#38BDF8" />
        </View>
        <Text style={styles.permissionTitle}>Cần quyền truy cập Camera</Text>
        <Text style={styles.permissionDesc}>{description}</Text>

        <Pressable
          onPress={onRequest}
          style={({ pressed }) => [styles.permissionPrimaryBtn, pressed && styles.btnPressed]}
        >
          <Text style={styles.permissionPrimaryText}>Cho phép truy cập</Text>
        </Pressable>

        {onBack && (
          <Pressable
            onPress={onBack}
            style={({ pressed }) => [styles.permissionSecondaryBtn, pressed && styles.btnPressed]}
          >
            <Text style={styles.permissionSecondaryText}>{backLabel}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

interface BiometricShutterButtonProps {
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  accentColor?: string;
}

export function BiometricShutterButton({
  onPress,
  disabled = false,
  loading = false,
  accentColor = '#FFFFFF',
}: BiometricShutterButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.shutterOuter,
        { borderColor: loading ? '#38BDF8' : accentColor },
        disabled && !loading && styles.shutterDisabled,
        pressed && !disabled && !loading && styles.shutterPressed,
      ]}
    >
      <View style={[styles.shutterInner, loading && styles.shutterInnerLoading]}>
        {loading ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <MaterialCommunityIcons name="camera" size={28} color="#0F172A" />
        )}
      </View>
    </Pressable>
  );
}

export function getFaceOvalGeometry(insetsTop: number, insetsBottom: number, ratio = 0.43) {
  const availableHeight = SCREEN_HEIGHT - insetsTop - insetsBottom;
  const ovalCenterY = insetsTop + availableHeight * ratio;
  const ovalTop = Math.round(ovalCenterY - FACE_OVAL_HEIGHT / 2);
  const ovalLeft = Math.round((SCREEN_WIDTH - FACE_OVAL_WIDTH) / 2);
  return { ovalTop, ovalLeft, ovalWidth: FACE_OVAL_WIDTH, ovalHeight: FACE_OVAL_HEIGHT };
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#070F18',
  },
  ovalFrame: {
    position: 'absolute',
    borderWidth: 1.5,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cornerBracket: {
    position: 'absolute',
    width: 24,
    height: 24,
  },
  bracketTL: {
    top: 14,
    left: 14,
    borderTopWidth: 3,
    borderLeftWidth: 3,
    borderTopLeftRadius: 14,
  },
  bracketTR: {
    top: 14,
    right: 14,
    borderTopWidth: 3,
    borderRightWidth: 3,
    borderTopRightRadius: 14,
  },
  bracketBL: {
    bottom: 14,
    left: 14,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
    borderBottomLeftRadius: 14,
  },
  bracketBR: {
    bottom: 14,
    right: 14,
    borderBottomWidth: 3,
    borderRightWidth: 3,
    borderBottomRightRadius: 14,
  },
  scanBeamWrapper: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: 3,
  },
  scanBeamLine: {
    width: '100%',
    height: 3,
    borderRadius: 2,
  },
  permissionContainer: {
    flex: 1,
    backgroundColor: '#070F18',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  permissionCard: {
    backgroundColor: '#102739',
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
    width: '100%',
    maxWidth: 360,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  permissionIconBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 18,
  },
  permissionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 8,
    textAlign: 'center',
  },
  permissionDesc: {
    fontSize: 14,
    color: '#CBD5E1',
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 24,
  },
  permissionPrimaryBtn: {
    backgroundColor: '#22C55E',
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 14,
    width: '100%',
    alignItems: 'center',
    marginBottom: 10,
  },
  permissionPrimaryText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  permissionSecondaryBtn: {
    paddingVertical: 13,
    paddingHorizontal: 24,
    borderRadius: 14,
    width: '100%',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  permissionSecondaryText: {
    color: '#E2E8F0',
    fontSize: 15,
    fontWeight: '600',
  },
  btnPressed: {
    transform: [{ scale: 0.97 }],
    opacity: 0.9,
  },
  shutterOuter: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 3.5,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  shutterInner: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  shutterInnerLoading: {
    backgroundColor: '#0EA5E9',
  },
  shutterPressed: {
    transform: [{ scale: 0.93 }],
  },
  shutterDisabled: {
    opacity: 0.45,
  },
});
