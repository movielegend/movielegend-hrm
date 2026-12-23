import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  AppStateStatus,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Path } from 'react-native-svg';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAuth } from '../../providers/AuthProvider';
import {
  isChristmasGreetingWindowActive,
  useSeasonalTheme,
} from '../../hooks/useSeasonalTheme';

const GREETING_STORAGE_PREFIX = 'christmas_greeting_seen_2026_';
const SERIF_FONT = Platform.OS === 'ios' ? 'Georgia' : 'serif';

async function hasSeenGreeting(userId: string): Promise<boolean> {
  const key = `${GREETING_STORAGE_PREFIX}${userId}`;
  try {
    if (Platform.OS === 'web') {
      return localStorage.getItem(key) === '1';
    }
    return (await SecureStore.getItemAsync(key)) === '1';
  } catch {
    return false;
  }
}

async function markGreetingSeen(userId: string): Promise<void> {
  const key = `${GREETING_STORAGE_PREFIX}${userId}`;
  try {
    if (Platform.OS === 'web') {
      localStorage.setItem(key, '1');
      return;
    }
    await SecureStore.setItemAsync(key, '1');
  } catch {
    // Ignore storage errors so closing popup never fails
  }
}

export function ChristmasGreetingModal() {
  const { user, isAuthenticated, isLoading } = useAuth();
  const { config } = useSeasonalTheme();
  const [visible, setVisible] = useState(false);

  const checkedSessionRef = useRef<string | null>(null);
  const scaleAnim = useRef(new Animated.Value(0.9)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  const evaluateAndShow = useCallback(async () => {
    if (!isAuthenticated || !user || isLoading) return;
    if (!isChristmasGreetingWindowActive(config)) return;

    if (checkedSessionRef.current === user.id) return;

    if (!config.previewGreetingForTest) {
      const seen = await hasSeenGreeting(user.id);
      if (seen) {
        checkedSessionRef.current = user.id;
        return;
      }
    }

    checkedSessionRef.current = user.id;
    setVisible(true);
  }, [config, isAuthenticated, isLoading, user]);

  useEffect(() => {
    if (!isAuthenticated || !user) {
      checkedSessionRef.current = null;
      setVisible(false);
      return;
    }

    const timer = setTimeout(() => {
      void evaluateAndShow();
    }, 650);

    return () => clearTimeout(timer);
  }, [evaluateAndShow, isAuthenticated, user]);

  // Re-check when app returns to foreground (e.g., opened on 24/12 and resumed after 03:00 on 25/12)
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        void evaluateAndShow();
      }
    });
    return () => subscription.remove();
  }, [evaluateAndShow]);

  useEffect(() => {
    if (!visible) return;
    scaleAnim.setValue(0.9);
    opacityAnim.setValue(0);
    Animated.parallel([
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 260,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        damping: 16,
        stiffness: 170,
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacityAnim, scaleAnim, visible]);

  const handleClose = async () => {
    setVisible(false);
    if (user?.id && !config.previewGreetingForTest) {
      await markGreetingSeen(user.id);
    }
  };

  if (!visible || !user) return null;

  const displayName = user.fullName || 'Bạn';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={() => void handleClose()}
    >
      <Animated.View style={[styles.backdrop, { opacity: opacityAnim }]}>
        <Animated.View style={[styles.cardWrap, { transform: [{ scale: scaleAnim }] }]}>
          <View style={styles.card}>
            {/* Top Envelope & Christmas Card Artwork */}
            <View style={styles.heroArtworkClip}>
              <Image
                source={require('../../../assets/christmas-card-cream.jpg')}
                style={styles.heroArtworkImage}
                resizeMode="cover"
              />
              <LinearGradient
                colors={['transparent', 'rgba(245, 239, 228, 0.72)', '#F5EFE4']}
                style={styles.heroFadeBottom}
                pointerEvents="none"
              />
              {/* Interactive Close Hit Target aligned with top-right X */}
              <Pressable
                onPress={() => void handleClose()}
                hitSlop={14}
                style={({ pressed }) => [styles.closeHitBtn, pressed && { opacity: 0.7 }]}
                accessibilityLabel="Đóng"
              />
            </View>

            {/* Cream Parchment Lower Body */}
            <LinearGradient
              colors={['#F5EFE4', '#F4EDE0', '#EFE6D7']}
              start={{ x: 0.5, y: 0 }}
              end={{ x: 0.5, y: 1 }}
              style={styles.bodySection}
            >
              <Text style={styles.merryText}>MERRY CHRISTMAS 2026</Text>

              <Text style={styles.title}>Giáng Sinh{'\n'}An Lành!</Text>

              {/* Gold Star Divider */}
              <View style={styles.dividerRow}>
                <View style={styles.dividerLine} />
                <Svg width={13} height={13} viewBox="0 0 14 14">
                  <Path
                    d="M 7 0.5 L 8.8 5 L 13.5 5.4 L 9.9 8.5 L 11 13.2 L 7 10.6 L 3 13.2 L 4.1 8.5 L 0.5 5.4 L 5.2 5 Z"
                    fill="#B9934E"
                  />
                </Svg>
                <View style={styles.dividerLine} />
              </View>

              <Text style={styles.message}>
                Chúc <Text style={styles.userName}>{displayName}</Text> một mùa Giáng sinh ấm áp,
                nhiều sức khỏe và tràn ngập niềm vui bên gia đình MovieLegend.
              </Text>

              <Text style={styles.signature}>—  MovieLegend People  —</Text>

              <Pressable
                onPress={() => void handleClose()}
                style={({ pressed }) => [styles.ctaWrap, pressed && { opacity: 0.9 }]}
              >
                <LinearGradient
                  colors={['#820D18', '#6B0812']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.ctaButton}
                >
                  <MaterialCommunityIcons name="gift-outline" size={20} color="#FFFFFF" />
                  <Text style={styles.ctaText}>Nhận lời chúc</Text>
                </LinearGradient>
              </Pressable>

              {/* Bottom corner holly & pine accents */}
              <Svg
                width={44}
                height={36}
                viewBox="0 0 44 36"
                style={styles.bottomCornerLeft}
                pointerEvents="none"
              >
                <Path d="M 4 32 Q 16 20 30 12" stroke="#36533A" strokeWidth={1.2} fill="none" />
                <Path d="M 8 28 L 4 16 M 13 24 L 10 12 M 18 20 L 16 9 M 23 17 L 23 7 M 12 27 L 25 27 M 17 22 L 30 22 M 22 18 L 34 17" stroke="#456B49" strokeWidth={1} />
                <Circle cx={15} cy={22} r={3} fill="#991B1B" />
                <Circle cx={20} cy={25} r={2.6} fill="#B91C1C" />
              </Svg>

              <Svg
                width={44}
                height={36}
                viewBox="0 0 44 36"
                style={styles.bottomCornerRight}
                pointerEvents="none"
              >
                <Path d="M 40 32 Q 28 20 14 12" stroke="#36533A" strokeWidth={1.2} fill="none" />
                <Path d="M 36 28 L 40 16 M 31 24 L 34 12 M 26 20 L 28 9 M 21 17 L 21 7 M 32 27 L 19 27 M 27 22 L 14 22 M 22 18 L 10 17" stroke="#456B49" strokeWidth={1} />
                <Circle cx={29} cy={22} r={3} fill="#991B1B" />
                <Circle cx={24} cy={25} r={2.6} fill="#B91C1C" />
              </Svg>
            </LinearGradient>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  cardWrap: {
    width: '100%',
    maxWidth: 344,
  },
  card: {
    borderRadius: 24,
    backgroundColor: '#F5EFE4',
    borderWidth: 1,
    borderColor: '#E5DAC8',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 18 },
    shadowOpacity: 0.32,
    shadowRadius: 28,
    elevation: 20,
  },
  heroArtworkClip: {
    width: '100%',
    height: 192,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#F5EFE4',
  },
  heroArtworkImage: {
    width: '100%',
    height: 432,
    position: 'absolute',
    top: 0,
    left: 0,
  },
  heroFadeBottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 30,
  },
  closeHitBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 38,
    height: 38,
    borderRadius: 19,
    zIndex: 10,
  },
  bodySection: {
    paddingHorizontal: 28,
    paddingTop: 4,
    paddingBottom: 24,
    alignItems: 'center',
    position: 'relative',
  },
  merryText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6E2025',
    letterSpacing: 3,
    marginBottom: 8,
  },
  title: {
    fontFamily: SERIF_FONT,
    fontWeight: '700',
    fontSize: 33,
    lineHeight: 38,
    color: '#7F0E18',
    textAlign: 'center',
    marginBottom: 12,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  dividerLine: {
    width: 58,
    height: 1,
    backgroundColor: '#C5A267',
  },
  message: {
    fontSize: 14,
    lineHeight: 22,
    color: '#3F2E28',
    textAlign: 'center',
    marginBottom: 12,
  },
  userName: {
    fontWeight: '800',
    color: '#7F0E18',
  },
  signature: {
    fontFamily: SERIF_FONT,
    fontStyle: 'italic',
    fontSize: 12.5,
    color: '#6E5A50',
    textAlign: 'center',
    marginBottom: 18,
  },
  ctaWrap: {
    width: '86%',
    borderRadius: 14,
    overflow: 'hidden',
    shadowColor: '#7F0E18',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 6,
  },
  ctaButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    paddingVertical: 13,
  },
  ctaText: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  bottomCornerLeft: {
    position: 'absolute',
    left: 6,
    bottom: 6,
  },
  bottomCornerRight: {
    position: 'absolute',
    right: 6,
    bottom: 6,
  },
});
