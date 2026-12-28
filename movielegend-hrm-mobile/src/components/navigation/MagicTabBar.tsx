import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  Animated,
  Dimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSegments } from 'expo-router';
import Svg, { Path } from 'react-native-svg';
import { useTabBarVisibilityState, setTabBarVisible } from './tabBarVisibility';

const BAR_HEIGHT = 60;
const TOP_OFFSET = 14;
const TOTAL_HEIGHT = BAR_HEIGHT + TOP_OFFSET;
const CIRCLE_SIZE = 54;
const DOCK_BG = '#0E2738';
const ICON_LIFT_Y = -17; // 27 (tâm vòng tròn) - 44 (tâm thanh pill)

interface RoleCircleTheme {
  circleBg: string;
  iconColor: string;
  borderColor?: string;
}

const ROLE_CIRCLE_THEMES: Record<string, RoleCircleTheme> = {
  leader: { circleBg: '#6BBF8A', iconColor: '#0E2738' },
  employee: { circleBg: '#6EA8E5', iconColor: '#0E2738' },
  admin: { circleBg: '#DC2626', iconColor: '#FFFFFF' },
  hr: {
    circleBg: '#1F2937',
    iconColor: '#FFFFFF',
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  accountant: { circleBg: '#E9C46A', iconColor: '#0E2738' },
};

const DEFAULT_CIRCLE_THEME: RoleCircleTheme = {
  circleBg: '#E9C46A',
  iconColor: '#0E2738',
};

/**
 * Tạo SVG path rộng 3 * width với 1 khe lõm (notch) ở chính giữa (1.5 * width).
 * Khi dịch chuyển bằng translateX trên UI thread bên trong container bo tròn overflow:hidden,
 * khe lõm sẽ trượt mượt 60fps theo vòng tròn vàng mà không cần re-render SVG.
 */
function buildSlidingNotchPath(width: number): string {
  const w = Math.max(width, 200);
  const totalW = w * 3;
  const cx = w * 1.5;
  const top = 0;
  const bottom = BAR_HEIGHT;
  const dip = 45; // 59 - TOP_OFFSET (14)

  return [
    `M 0 ${top}`,
    `L ${cx - 48} ${top}`,
    `C ${cx - 36} ${top}, ${cx - 33} ${top + 10}, ${cx - 32} ${top + 17}`,
    `C ${cx - 30} ${top + 34}, ${cx - 17} ${dip}, ${cx} ${dip}`,
    `C ${cx + 17} ${dip}, ${cx + 30} ${top + 34}, ${cx + 32} ${top + 17}`,
    `C ${cx + 33} ${top + 10}, ${cx + 36} ${top}, ${cx + 48} ${top}`,
    `L ${totalW} ${top}`,
    `L ${totalW} ${bottom}`,
    `L 0 ${bottom}`,
    'Z',
  ].join(' ');
}

export const MagicTabBar = React.memo(function MagicTabBar(props: any) {
  const {
    state,
    descriptors,
    navigation,
    emitter,
    navigateToTab,
  } = props;
  const insets = useSafeAreaInsets();
  const segments = useSegments();
  const roleKey = String(segments[0] ?? '').toLowerCase();
  const roleTheme = ROLE_CIRCLE_THEMES[roleKey] ?? DEFAULT_CIRCLE_THEME;
  const screenWidth = Dimensions.get('window').width;
  const [containerWidth, setContainerWidth] = useState(Math.min(screenWidth - 32, 420));
  const isTabBarVisible = useTabBarVisibilityState();

  const visibleRoutes = state.routes.filter((route: any) => {
    const descriptor = descriptors[route.key];
    if (!descriptor) return false;
    const { options } = descriptor;
    return (options as any).href !== null && (options.tabBarItemStyle as any)?.display !== 'none';
  });

  const numTabs = visibleRoutes.length;
  const tabWidth = containerWidth > 0 && numTabs > 0 ? containerWidth / numTabs : 0;

  const currentRouteKey = state.routes[state.index]?.key;
  const activeVisibleIndex = visibleRoutes.findIndex((r: any) => r.key === currentRouteKey);
  const isCurrentRouteVisible = activeVisibleIndex >= 0;
  const safeIndex = isCurrentRouteVisible ? activeVisibleIndex : Math.floor(numTabs / 2);

  const initialCircleX =
    tabWidth > 0 ? tabWidth * safeIndex + (tabWidth - CIRCLE_SIZE) / 2 : 0;
  const initialNotchOffset =
    tabWidth > 0 ? tabWidth * safeIndex + tabWidth / 2 - containerWidth / 2 : 0;

  const circleTranslateX = useRef(new Animated.Value(initialCircleX)).current;
  const notchTranslateX = useRef(new Animated.Value(initialNotchOffset)).current;
  const circleScaleAnim = useRef(new Animated.Value(1)).current;
  const translateYAnim = useRef(new Animated.Value(0)).current;
  const iconLiftAnims = useRef<Animated.Value[]>(
    Array.from({ length: 8 }, (_, idx) => new Animated.Value(idx === safeIndex ? 1 : 0)),
  ).current;

  useEffect(() => {
    Animated.spring(translateYAnim, {
      toValue: isTabBarVisible ? 0 : 140,
      damping: 18,
      mass: 0.6,
      stiffness: 160,
      useNativeDriver: true,
    }).start();
  }, [isTabBarVisible, translateYAnim]);

  useEffect(() => {
    setTabBarVisible(true);
  }, [state.index]);

  useEffect(() => {
    if (tabWidth <= 0 || !isCurrentRouteVisible) return;

    const targetCircleX = tabWidth * activeVisibleIndex + (tabWidth - CIRCLE_SIZE) / 2;
    const targetNotchOffset =
      tabWidth * activeVisibleIndex + tabWidth / 2 - containerWidth / 2;

    const springConfig = {
      damping: 16,
      mass: 0.7,
      stiffness: 170,
      useNativeDriver: true,
    };

    const animations: Animated.CompositeAnimation[] = [
      Animated.spring(circleTranslateX, {
        toValue: targetCircleX,
        ...springConfig,
      }),
      Animated.spring(notchTranslateX, {
        toValue: targetNotchOffset,
        ...springConfig,
      }),
      Animated.sequence([
        Animated.timing(circleScaleAnim, {
          toValue: 0.9,
          duration: 70,
          useNativeDriver: true,
        }),
        Animated.spring(circleScaleAnim, {
          toValue: 1,
          damping: 12,
          stiffness: 200,
          useNativeDriver: true,
        }),
      ]),
    ];

    visibleRoutes.forEach((_: any, idx: number) => {
      const anim = iconLiftAnims[idx];
      if (!anim) return;
      animations.push(
        Animated.spring(anim, {
          toValue: idx === activeVisibleIndex ? 1 : 0,
          damping: 16,
          mass: 0.65,
          stiffness: 180,
          useNativeDriver: true,
        }),
      );
    });

    Animated.parallel(animations).start();
  }, [activeVisibleIndex, tabWidth, containerWidth, isCurrentRouteVisible]);

  const safeBottom = insets.bottom;
  const bottomMargin = Math.max(safeBottom > 0 ? safeBottom + 8 : 16, 16);

  return (
    <Animated.View
      style={[
        styles.dockOuterContainer,
        {
          bottom: bottomMargin,
          transform: [{ translateY: translateYAnim }],
        },
      ]}
      pointerEvents={isTabBarVisible ? 'box-none' : 'none'}
    >
      <View
        style={styles.dockWrapper}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          if (w > 0 && Math.abs(w - containerWidth) > 1) {
            setContainerWidth(w);
          }
        }}
      >
        {/* Thanh pill xanh đậm bo tròn 2 đầu + khe lõm trượt mượt theo tab đang chọn */}
        <View style={styles.pillClipContainer} pointerEvents="none">
          <Animated.View
            style={{
              width: containerWidth * 3,
              height: BAR_HEIGHT,
              marginLeft: -containerWidth,
              transform: [{ translateX: notchTranslateX }],
            }}
          >
            <Svg
              width={containerWidth * 3}
              height={BAR_HEIGHT}
              viewBox={`0 0 ${Math.max(containerWidth, 200) * 3} ${BAR_HEIGHT}`}
            >
              <Path d={buildSlidingNotchPath(containerWidth)} fill={DOCK_BG} />
            </Svg>
          </Animated.View>
        </View>

        {/* Vòng tròn màu theo role di chuyển mượt vào đúng mục đang chọn */}
        {tabWidth > 0 && isCurrentRouteVisible && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.floatingActiveCircle,
              {
                backgroundColor: roleTheme.circleBg,
                borderWidth: roleTheme.borderColor ? 1.5 : 0,
                borderColor: roleTheme.borderColor ?? 'transparent',
                transform: [
                  { translateX: circleTranslateX },
                  { scale: circleScaleAnim },
                ],
              },
            ]}
          />
        )}

        {/* Hàng các tab */}
        <View style={styles.tabsRow}>
          {visibleRoutes.map((route: any, index: number) => {
            const descriptor = descriptors[route.key];
            if (!descriptor) return null;
            const { options } = descriptor;
            const isFocused = isCurrentRouteVisible && activeVisibleIndex === index;
            const label =
              options.tabBarLabel !== undefined
                ? options.tabBarLabel
                : options.title !== undefined
                  ? options.title
                  : route.name;

            const liftAnim = iconLiftAnims[index] ?? new Animated.Value(isFocused ? 1 : 0);
            const iconTranslateY = liftAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [0, ICON_LIFT_Y],
            });
            const iconScale = liftAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [1, 1.06],
            });

            const onPress = () => {
              const navEmitter = navigation?.emit ? navigation : emitter;
              const event = navEmitter?.emit
                ? navEmitter.emit({
                  type: 'tabPress',
                  target: route.key,
                  canPreventDefault: true,
                })
                : { defaultPrevented: false };

              if (!isFocused && !event?.defaultPrevented) {
                if (navigateToTab) {
                  navigateToTab(route.key);
                } else if (navigation?.navigate) {
                  navigation.navigate(route.name, route.params);
                } else if (descriptor?.navigation?.navigate) {
                  descriptor.navigation.navigate(route.name, route.params);
                }
              } else if (isFocused) {
                Animated.sequence([
                  Animated.timing(circleScaleAnim, {
                    toValue: 1.08,
                    duration: 70,
                    useNativeDriver: true,
                  }),
                  Animated.spring(circleScaleAnim, {
                    toValue: 1,
                    damping: 10,
                    stiffness: 180,
                    useNativeDriver: true,
                  }),
                ]).start();
              }
            };

            return (
              <Pressable
                key={route.key}
                accessibilityRole="button"
                accessibilityState={isFocused ? { selected: true } : {}}
                accessibilityLabel={
                  options.tabBarAccessibilityLabel ||
                  (typeof label === 'string' ? label : undefined)
                }
                onPress={onPress}
                style={styles.tabItem}
              >
                <Animated.View
                  style={[
                    styles.iconBox,
                    {
                      transform: [
                        { translateY: iconTranslateY },
                        { scale: iconScale },
                      ],
                    },
                  ]}
                >
                  {options.tabBarIcon
                    ? options.tabBarIcon({
                      color: isFocused
                        ? roleTheme.iconColor
                        : 'rgba(226, 232, 240, 0.85)',
                      focused: isFocused,
                      size: 24,
                    })
                    : null}

                  {options.tabBarBadge !== undefined && (
                    <View
                      style={[
                        styles.badgePill,
                        isFocused && { borderColor: roleTheme.circleBg },
                      ]}
                    >
                      <Text style={styles.badgeText} numberOfLines={1}>
                        {options.tabBarBadge}
                      </Text>
                    </View>
                  )}
                </Animated.View>
              </Pressable>
            );
          })}
        </View>
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  dockOuterContainer: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 999,
  },
  dockWrapper: {
    width: '100%',
    maxWidth: 420,
    height: TOTAL_HEIGHT,
    position: 'relative',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 10,
  },
  pillClipContainer: {
    position: 'absolute',
    top: TOP_OFFSET,
    left: 0,
    right: 0,
    height: BAR_HEIGHT,
    borderRadius: BAR_HEIGHT / 2,
    overflow: 'hidden',
    zIndex: 1,
  },
  floatingActiveCircle: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    zIndex: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 8,
  },
  tabsRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: TOTAL_HEIGHT,
    zIndex: 20,
  },
  tabItem: {
    flex: 1,
    height: BAR_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBox: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  badgePill: {
    position: 'absolute',
    top: 1,
    right: 1,
    backgroundColor: '#EF4444',
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    borderWidth: 1.5,
    borderColor: DOCK_BG,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
});
