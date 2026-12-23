import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  Animated,
  Dimensions,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, Path, RadialGradient, Stop, LinearGradient as SvgLinearGradient } from 'react-native-svg';
import { useTabBarVisibilityState, setTabBarVisible } from './tabBarVisibility';
import { useSeasonalTheme } from '../../hooks/useSeasonalTheme';

const DOCK_HEIGHT = 60;
const INDICATOR_WIDTH = 54;
const INDICATOR_HEIGHT = 44;

export const MagicTabBar = React.memo(function MagicTabBar(props: any) {
  const {
    state,
    descriptors,
    navigation,
    emitter,
    navigateToTab,
  } = props;
  const insets = useSafeAreaInsets();
  const screenWidth = Dimensions.get('window').width;
  const [containerWidth, setContainerWidth] = useState(screenWidth - 36);
  const isTabBarVisible = useTabBarVisibilityState();
  const { isNoelActive } = useSeasonalTheme();

  // Lọc ra danh sách các tab được phép hiển thị trên thanh điều hướng đáy
  const visibleRoutes = state.routes.filter((route: any) => {
    const descriptor = descriptors[route.key];
    if (!descriptor) return false;
    const { options } = descriptor;
    return (options as any).href !== null && (options.tabBarItemStyle as any)?.display !== 'none';
  });

  const numTabs = visibleRoutes.length;
  const tabWidth = containerWidth > 0 && numTabs > 0 ? containerWidth / numTabs : 0;

  // Xác định vị trí tab đang active trong danh sách visibleRoutes
  const currentRouteKey = state.routes[state.index]?.key;
  const activeVisibleIndex = visibleRoutes.findIndex((r: any) => r.key === currentRouteKey);
  const isCurrentRouteVisible = activeVisibleIndex >= 0;
  const safeIndex = isCurrentRouteVisible ? activeVisibleIndex : 0;

  const snowflakePositions = [0.13, 0.21, 0.28, 0.36, 0.44, 0.59, 0.67, 0.75, 0.83, 0.90];

  // Tọa độ X ban đầu cho con trượt pill chỉ báo
  const initialPillX = tabWidth > 0 ? tabWidth * safeIndex + (tabWidth - INDICATOR_WIDTH) / 2 : 0;

  const pillTranslateX = useRef(new Animated.Value(initialPillX)).current;
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const translateYAnim = useRef(new Animated.Value(0)).current;
  const shimmerAnim = useRef(new Animated.Value(0.55)).current;

  useEffect(() => {
    if (!isNoelActive) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmerAnim, {
          toValue: 1,
          duration: 1900,
          useNativeDriver: true,
        }),
        Animated.timing(shimmerAnim, {
          toValue: 0.45,
          duration: 1900,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [isNoelActive, shimmerAnim]);

  // Khi cuộn trang lên/xuống: hiệu ứng trượt ẩn xuống đáy (140px) hoặc đẩy lên lại (0px)
  useEffect(() => {
    Animated.spring(translateYAnim, {
      toValue: isTabBarVisible ? 0 : 140,
      damping: 18,
      mass: 0.6,
      stiffness: 160,
      useNativeDriver: true,
    }).start();
  }, [isTabBarVisible]);

  // Luôn đảm bảo hiện lại tab bar khi bấm chuyển tab
  useEffect(() => {
    setTabBarVisible(true);
  }, [state.index]);

  // Lắng nghe chuyển tab để chạy animation lò xo 60fps Native Driver
  useEffect(() => {
    if (tabWidth > 0 && isCurrentRouteVisible) {
      const targetPillX = tabWidth * activeVisibleIndex + (tabWidth - INDICATOR_WIDTH) / 2;

      Animated.parallel([
        Animated.spring(pillTranslateX, {
          toValue: targetPillX,
          damping: 18,
          mass: 0.6,
          stiffness: 160,
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.timing(scaleAnim, {
            toValue: 0.94,
            duration: 60,
            useNativeDriver: true,
          }),
          Animated.spring(scaleAnim, {
            toValue: 1,
            damping: 12,
            stiffness: 180,
            useNativeDriver: true,
          }),
        ]),
      ]).start();
    }
  }, [activeVisibleIndex, tabWidth, isCurrentRouteVisible]);

  // Khoảng cách nổi cách đáy màn hình: tính chuẩn theo Safe Area (Home indicator iOS & Gesture navigation Android)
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
        style={[
          styles.dockCapsule,
          isNoelActive && styles.dockCapsuleNoel,
        ]}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          if (w > 0 && Math.abs(w - containerWidth) > 1) {
            setContainerWidth(w);
          }
        }}
      >
        {isNoelActive && (
          <View style={styles.dockBgClip} pointerEvents="none">
            <Svg
              width={containerWidth}
              height={DOCK_HEIGHT}
              viewBox={`0 0 ${Math.max(containerWidth, 120)} ${DOCK_HEIGHT}`}
              style={StyleSheet.absoluteFill}
            >
              <Defs>
                <RadialGradient id="flakeGlow" cx="50%" cy="50%" r="50%">
                  <Stop offset="0%" stopColor="#FEF3C7" stopOpacity="0.55" />
                  <Stop offset="55%" stopColor="#FDE68A" stopOpacity="0.18" />
                  <Stop offset="100%" stopColor="#0D2B42" stopOpacity="0" />
                </RadialGradient>
                <RadialGradient id="redBauble" cx="35%" cy="30%" r="65%">
                  <Stop offset="0%" stopColor="#EF4444" />
                  <Stop offset="60%" stopColor="#991B1B" />
                  <Stop offset="100%" stopColor="#450A0A" />
                </RadialGradient>
                <RadialGradient id="creamBauble" cx="35%" cy="30%" r="65%">
                  <Stop offset="0%" stopColor="#FFFDF7" />
                  <Stop offset="65%" stopColor="#E5D5B5" />
                  <Stop offset="100%" stopColor="#A6926E" />
                </RadialGradient>
              </Defs>

              {/* Delicate 5-scallop silver wire starting from pine tip */}
              {(() => {
                const startX = 40;
                const endX = Math.max(containerWidth - 22, 120);
                const span = endX - startX;
                const scallops = 5;
                const segW = span / scallops;
                const wirePath = Array.from({ length: scallops }, (_, i) => {
                  const x0 = startX + i * segW;
                  const xMid = x0 + segW * 0.5;
                  const x1 = x0 + segW;
                  return `${i === 0 ? `M ${x0} 5.5` : ''} Q ${xMid.toFixed(1)} 10.5 ${x1.toFixed(1)} 5.5`;
                }).join(' ');

                // Helper to get wire Y at normalized t in [0, 1] along each scallop
                const getWireY = (x: number) => {
                  const local = ((x - startX) % segW) / segW;
                  // Quadratic Bezier y(t) = (1-t)^2*5.5 + 2*(1-t)*t*10.5 + t^2*5.5 = 5.5 + 10*t*(1-t)
                  return 5.5 + 10 * local * (1 - local);
                };

                return (
                  <>
                    <Path
                      d={wirePath}
                      fill="none"
                      stroke="rgba(226, 232, 240, 0.55)"
                      strokeWidth={0.85}
                    />

                    {/* Lush feathery top-left pine sprig hugging the rounded corner + 2 berries */}
                    <Path d="M 10 24 Q 22 11 40 5.5" stroke="#244E35" strokeWidth={1.7} fill="none" />
                    {/* Under-layer dark pine needles */}
                    <Path
                      d="M 12 22 L 8 15 M 14 20 L 11 12 M 17 17 L 14 9 M 20 15 L 18 7 M 23 13 L 22 5 M 26 11 L 26 4 M 30 9 L 31 3 M 34 7 L 36 2 M 14 22 L 21 24 M 17 19 L 25 21 M 21 16 L 29 18 M 25 13 L 33 15 M 29 10 L 37 12 M 34 8 L 41 9"
                      stroke="#255438"
                      strokeWidth={1.25}
                      strokeLinecap="round"
                    />
                    {/* Top-layer bright feathery pine needles */}
                    <Path
                      d="M 13 21 L 12 13 M 16 18 L 16 10 M 19 16 L 20 8 M 22 14 L 24 6 M 25 12 L 28 5 M 29 10 L 33 4 M 33 8 L 38 3 M 15 21 L 23 21 M 19 18 L 27 18 M 23 15 L 31 15 M 28 12 L 36 12 M 32 9 L 40 8"
                      stroke="#5CA374"
                      strokeWidth={0.95}
                      strokeLinecap="round"
                    />
                    <Circle cx={22.5} cy={17.5} r={2.7} fill="url(#redBauble)" />
                    <Circle cx={21.6} cy={16.6} r={0.75} fill="rgba(255,255,255,0.7)" />
                    <Circle cx={27.2} cy={18.2} r={2.5} fill="url(#redBauble)" />
                    <Circle cx={26.3} cy={17.3} r={0.7} fill="rgba(255,255,255,0.7)" />

                    {/* 10 Branched crystal snowflakes hanging cleanly from the wire */}
                    {snowflakePositions.map((rx, idx) => {
                      const cx = Math.round(containerWidth * rx);
                      const wy = getWireY(cx);
                      const cy = wy + 6.5;
                      const r = 3.6;
                      return (
                        <React.Fragment key={idx}>
                          <Path
                            d={`M ${cx} ${wy} L ${cx} ${cy - r}`}
                            stroke="rgba(226, 232, 240, 0.5)"
                            strokeWidth={0.6}
                          />
                          <Circle cx={cx} cy={cy} r={6.8} fill="url(#flakeGlow)" />
                          {/* 6 crystal arms + tiny branch ticks */}
                          <Path
                            d={`M ${cx} ${cy - r} L ${cx} ${cy + r} M ${cx - r * 0.86} ${cy - r * 0.5} L ${cx + r * 0.86} ${cy + r * 0.5} M ${cx + r * 0.86} ${cy - r * 0.5} L ${cx - r * 0.86} ${cy + r * 0.5} M ${cx - 1.1} ${cy - r * 0.68} L ${cx} ${cy - r * 0.45} L ${cx + 1.1} ${cy - r * 0.68} M ${cx - 1.1} ${cy + r * 0.68} L ${cx} ${cy + r * 0.45} L ${cx + 1.1} ${cy + r * 0.68}`}
                            stroke="#FFFBEB"
                            strokeWidth={0.85}
                            strokeLinecap="round"
                            fill="none"
                          />
                          <Circle cx={cx} cy={cy} r={0.85} fill="#FFFFFF" />
                        </React.Fragment>
                      );
                    })}
                  </>
                );
              })()}

              {/* Tiny scattered snow dots */}
              <Circle cx={Math.round(containerWidth * 0.21)} cy={35} r={1.6} fill="rgba(255, 255, 255, 0.85)" />
              <Circle cx={Math.round(containerWidth * 0.61)} cy={39} r={1.6} fill="rgba(255, 255, 255, 0.85)" />
              <Circle cx={Math.round(containerWidth * 0.80)} cy={42} r={1.5} fill="rgba(255, 255, 255, 0.8)" />

              {/* Bottom-right cream bow & 2 glossy baubles */}
              {(() => {
                const bx = Math.max(containerWidth - 22, 90);
                return (
                  <>
                    <Path
                      d={`M ${bx - 5.5} 37 Q ${bx - 1.5} 39.5 ${bx} 40.5 Q ${bx + 1.5} 39.5 ${bx + 5.5} 37 Q ${bx + 2} 41.5 ${bx} 40.5 Q ${bx - 2} 41.5 ${bx - 5.5} 37 Z`}
                      fill="#F3E8D2"
                    />
                    <Path
                      d={`M ${bx} 40.5 L ${bx - 2.5} 43.5 M ${bx} 40.5 L ${bx + 2.5} 44.5`}
                      stroke="#E5D5B5"
                      strokeWidth={0.9}
                    />
                    <Circle cx={bx - 3.5} cy={46.5} r={4} fill="url(#redBauble)" />
                    <Circle cx={bx - 4.7} cy={45.1} r={1.1} fill="rgba(255, 255, 255, 0.55)" />
                    <Circle cx={bx + 3.4} cy={48} r={3.1} fill="url(#creamBauble)" />
                    <Circle cx={bx + 2.5} cy={46.9} r={0.9} fill="rgba(255, 255, 255, 0.7)" />
                  </>
                );
              })()}
            </Svg>

            <Animated.View
              style={[StyleSheet.absoluteFill, { opacity: shimmerAnim }]}
              pointerEvents="none"
            >
              <Svg
                width={containerWidth}
                height={DOCK_HEIGHT}
                viewBox={`0 0 ${Math.max(containerWidth, 120)} ${DOCK_HEIGHT}`}
              >
                {snowflakePositions
                  .filter((_, idx) => idx % 2 === 1)
                  .map((rx, idx) => (
                    <Circle
                      key={idx}
                      cx={Math.round(containerWidth * rx)}
                      cy={18.5}
                      r={7.5}
                      fill="rgba(254, 243, 199, 0.2)"
                    />
                  ))}
              </Svg>
            </Animated.View>
          </View>
        )}

        {/* Con trượt Pill hình bầu dục / Oval capsule indicator theo tab đang active */}
        {tabWidth > 0 && isCurrentRouteVisible && (
          <Animated.View
            style={[
              styles.activePillIndicator,
              isNoelActive && styles.activePillIndicatorNoel,
              {
                transform: [
                  { translateX: pillTranslateX },
                  { scale: scaleAnim },
                ],
              },
            ]}
            pointerEvents="none"
          />
        )}

        {/* Santa Hat overlay above tabsRow so it perches cleanly on the active circle */}
        {isNoelActive && tabWidth > 0 && isCurrentRouteVisible && (
          <Animated.View
            style={[
              styles.santaHatFollower,
              {
                transform: [
                  { translateX: pillTranslateX },
                  { scale: scaleAnim },
                ],
              },
            ]}
            pointerEvents="none"
          >
            <Svg width={36} height={28} viewBox="0 0 36 28">
              <Defs>
                <SvgLinearGradient id="santaHatRed" x1="0.1" y1="0" x2="0.9" y2="1">
                  <Stop offset="0%" stopColor="#EF4444" />
                  <Stop offset="55%" stopColor="#DC2626" />
                  <Stop offset="100%" stopColor="#991B1B" />
                </SvgLinearGradient>
                <SvgLinearGradient id="santaHatFur" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor="#FFFFFF" />
                  <Stop offset="100%" stopColor="#E2E8F0" />
                </SvgLinearGradient>
              </Defs>
              {/* Curved red Santa hat perched on top-right of active circle */}
              <Path
                d="M 5 14 Q 14 2 25 8 Q 31 12 30 19 Q 25 14 21 18 Q 14 14 5 14 Z"
                fill="url(#santaHatRed)"
              />
              {/* Soft curved white fur brim */}
              <Path
                d="M 3.5 13.5 Q 13 13 21.5 19.5 Q 20.5 22.8 17.5 21.8 Q 11 17 4.2 16.5 Q 2 15.2 3.5 13.5 Z"
                fill="url(#santaHatFur)"
              />
              {/* Fluffy white pom-pom hanging down-right */}
              <Circle cx={30} cy={19.5} r={3.6} fill="url(#santaHatFur)" />
            </Svg>
          </Animated.View>
        )}

        {/* Hàng các tab điều hướng (icon-only gọn gàng, sắc nét) */}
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
                  Animated.timing(scaleAnim, { toValue: 1.12, duration: 60, useNativeDriver: true }),
                  Animated.spring(scaleAnim, { toValue: 1, damping: 10, stiffness: 180, useNativeDriver: true }),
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
                <View style={styles.iconBox}>
                  {options.tabBarIcon
                    ? options.tabBarIcon({
                      color: isFocused ? '#FFFFFF' : 'rgba(255, 255, 255, 0.68)',
                      focused: isFocused,
                      size: 24,
                    })
                    : null}

                  {/* Huy hiệu thông báo nếu có */}
                  {options.tabBarBadge !== undefined && (
                    <View style={[styles.badgePill, isNoelActive && styles.badgePillNoel]}>
                      <Text style={styles.badgeText} numberOfLines={1}>
                        {options.tabBarBadge}
                      </Text>
                    </View>
                  )}
                </View>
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
    left: 18,
    right: 18,
    alignItems: 'center',
    zIndex: 999,
  },
  dockCapsule: {
    width: '100%',
    maxWidth: 420,
    height: DOCK_HEIGHT,
    backgroundColor: '#102739', // Màu chủ đạo #102739 đồng bộ
    borderRadius: DOCK_HEIGHT / 2, // Bo tròn dạng viên thuốc hoàn hảo
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 14,
    elevation: 12,
    position: 'relative',
    overflow: 'hidden',
  },
  // Vùng pill bầu dục nổi bật của tab đang active
  activePillIndicator: {
    position: 'absolute',
    top: (DOCK_HEIGHT - INDICATOR_HEIGHT) / 2,
    width: INDICATOR_WIDTH,
    height: INDICATOR_HEIGHT,
    borderRadius: INDICATOR_HEIGHT / 2,
    backgroundColor: 'rgba(255, 255, 255, 0.16)', // Highlight nhẹ sang trọng đồng bộ với màu nền
    zIndex: 5,
  },
  tabsRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: DOCK_HEIGHT,
    zIndex: 15,
  },
  tabItem: {
    flex: 1,
    height: DOCK_HEIGHT,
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
    top: 0,
    right: 0,
    backgroundColor: '#EF4444',
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    borderWidth: 1.5,
    borderColor: '#102739',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  dockCapsuleNoel: {
    backgroundColor: '#0C2A41',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    overflow: 'visible',
  },
  dockBgClip: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: DOCK_HEIGHT / 2,
    overflow: 'hidden',
  },
  activePillIndicatorNoel: {
    top: (DOCK_HEIGHT - 48) / 2,
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#234B69',
    marginLeft: (INDICATOR_WIDTH - 48) / 2,
  },
  santaHatFollower: {
    position: 'absolute',
    top: -1,
    left: 26,
    zIndex: 25,
  },
  badgePillNoel: {
    borderColor: '#0C2A41',
  },
});
