import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

const ACTION_WIDTH = 186;
const OPEN_THRESHOLD = 65;

interface SwipeableChatRowProps {
  children: React.ReactNode;
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  isMuted?: boolean;
  isPinned?: boolean;
  canDelete?: boolean;
  onToggleMute: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
}

export const SwipeableChatRow = React.memo(function SwipeableChatRow({
  children,
  isOpen,
  onOpen,
  onClose,
  isMuted = false,
  isPinned = false,
  canDelete = true,
  onToggleMute,
  onTogglePin,
  onDelete,
}: SwipeableChatRowProps) {
  const translateX = useRef(new Animated.Value(0)).current;
  const isOpenRef = useRef(isOpen);
  const startXRef = useRef(0);
  const animRef = useRef<Animated.CompositeAnimation | null>(null);

  const animateTo = (target: number, velocity = 0) => {
    animRef.current?.stop();
    const anim =
      Math.abs(velocity) > 0.2
        ? Animated.spring(translateX, {
            toValue: target,
            velocity,
            damping: 26,
            stiffness: 260,
            mass: 0.75,
            overshootClamping: target === 0,
            useNativeDriver: true,
          })
        : Animated.timing(translateX, {
            toValue: target,
            duration: 210,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          });
    animRef.current = anim;
    anim.start();
  };

  useEffect(() => {
    if (isOpenRef.current !== isOpen) {
      isOpenRef.current = isOpen;
      animateTo(isOpen ? -ACTION_WIDTH : 0);
    }
  }, [isOpen]);

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) => {
        const dx = Math.abs(gesture.dx);
        const dy = Math.abs(gesture.dy);
        return dx > 6 && dx > dy * 1.15;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        animRef.current?.stop();
        startXRef.current = isOpenRef.current ? -ACTION_WIDTH : 0;
      },
      onPanResponderMove: (_, gesture) => {
        const raw = startXRef.current + gesture.dx;
        // Rubber-band nhẹ khi kéo quá lề trái hoặc kéo sang phải
        let next = raw;
        if (raw > 0) {
          next = raw * 0.2;
        } else if (raw < -ACTION_WIDTH) {
          next = -ACTION_WIDTH + (raw + ACTION_WIDTH) * 0.25;
        }
        translateX.setValue(next);
      },
      onPanResponderRelease: (_, gesture) => {
        const finalPos = startXRef.current + gesture.dx;
        const shouldOpen = gesture.vx < -0.35 || (gesture.vx <= 0.15 && finalPos < -OPEN_THRESHOLD);

        if (shouldOpen) {
          isOpenRef.current = true;
          animateTo(-ACTION_WIDTH, gesture.vx);
          if (!isOpen) onOpen();
        } else {
          isOpenRef.current = false;
          animateTo(0, gesture.vx);
          if (isOpen) onClose();
        }
      },
      onPanResponderTerminate: (_, gesture) => {
        const finalPos = startXRef.current + gesture.dx;
        if (finalPos < -OPEN_THRESHOLD) {
          isOpenRef.current = true;
          animateTo(-ACTION_WIDTH);
          if (!isOpen) onOpen();
        } else {
          isOpenRef.current = false;
          animateTo(0);
          if (isOpen) onClose();
        }
      },
    }),
  ).current;

  const actionsScale = translateX.interpolate({
    inputRange: [-ACTION_WIDTH, -100, -30, 0],
    outputRange: [1, 0.92, 0.65, 0.45],
    extrapolate: 'clamp',
  });

  const actionsOpacity = translateX.interpolate({
    inputRange: [-ACTION_WIDTH, -60, -15, 0],
    outputRange: [1, 0.85, 0.25, 0],
    extrapolate: 'clamp',
  });

  return (
    <View style={styles.rowContainer}>
      {/* Hidden Action Buttons Behind Row */}
      <Animated.View
        style={[
          styles.actionsWrap,
          {
            opacity: actionsOpacity,
            transform: [{ scale: actionsScale }],
          },
        ]}
      >
        <Pressable
          style={styles.actionCol}
          onPress={() => {
            isOpenRef.current = false;
            animateTo(0);
            onClose();
            onToggleMute();
          }}
        >
          <View style={[styles.circleBtn, { backgroundColor: '#94A3B8' }]}>
            <MaterialCommunityIcons
              name={isMuted ? 'bell-outline' : 'bell-off-outline'}
              size={20}
              color="#FFFFFF"
            />
          </View>
          <Text style={styles.actionLabel}>{isMuted ? 'Bật TB' : 'Tắt TB'}</Text>
        </Pressable>

        <Pressable
          style={styles.actionCol}
          onPress={() => {
            isOpenRef.current = false;
            animateTo(0);
            onClose();
            onTogglePin();
          }}
        >
          <View style={[styles.circleBtn, { backgroundColor: '#F59E0B' }]}>
            <MaterialCommunityIcons
              name={isPinned ? 'pin-off-outline' : 'pin'}
              size={20}
              color="#FFFFFF"
            />
          </View>
          <Text style={styles.actionLabel}>{isPinned ? 'Bỏ ghim' : 'Ghim'}</Text>
        </Pressable>

        <Pressable
          style={[styles.actionCol, !canDelete && { opacity: 0.4 }]}
          disabled={!canDelete}
          onPress={() => {
            isOpenRef.current = false;
            animateTo(0);
            onClose();
            onDelete();
          }}
        >
          <View style={[styles.circleBtn, { backgroundColor: '#EF4444' }]}>
            <MaterialCommunityIcons name="trash-can-outline" size={20} color="#FFFFFF" />
          </View>
          <Text style={styles.actionLabel}>Xóa</Text>
        </Pressable>
      </Animated.View>

      {/* Foreground Row Content */}
      <Animated.View
        style={[styles.foreground, { transform: [{ translateX }] }]}
        {...panResponder.panHandlers}
      >
        {children}
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  rowContainer: {
    position: 'relative',
    overflow: 'hidden',
  },
  actionsWrap: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 6,
    width: ACTION_WIDTH - 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
  },
  actionCol: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    width: 56,
  },
  circleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  foreground: {
    backgroundColor: '#FFFFFF',
  },
});
