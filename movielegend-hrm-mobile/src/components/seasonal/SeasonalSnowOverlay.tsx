import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Dimensions, Easing, LayoutChangeEvent, StyleSheet, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Svg, { Circle, Defs, LinearGradient as SvgLinearGradient, Path, Stop } from 'react-native-svg';
import { useSeasonalTheme } from '../../hooks/useSeasonalTheme';

const { width: WINDOW_WIDTH } = Dimensions.get('window');

interface SnowflakeSpec {
  id: number;
  xRatio: number;
  size: number;
  duration: number;
  initialPhase: number;
  driftX: number;
  opacity: number;
  isIcon: boolean;
}

interface SeasonalSnowOverlayProps {
  /** Height covered by overlapping card below the header (default 68px for heroCard). */
  bottomInset?: number;
}

const SNOWFLAKE_COUNT = 22;

export function SeasonalSnowOverlay({ bottomInset = 68 }: SeasonalSnowOverlayProps) {
  const { showSnowfall } = useSeasonalTheme();
  const [containerSize, setContainerSize] = useState({ width: WINDOW_WIDTH, height: 220 });

  const flakes = useMemo<SnowflakeSpec[]>(() => {
    return Array.from({ length: SNOWFLAKE_COUNT }, (_, idx) => ({
      id: idx,
      xRatio: ((idx * 0.6180339887) % 1) * 0.94 + 0.03,
      size: idx % 5 === 0 ? 11 : 3.5 + (idx % 3) * 1.4,
      duration: 3400 + (idx % 5) * 650,
      initialPhase: (idx * 0.27) % 1,
      driftX: (idx % 2 === 0 ? 1 : -1) * (8 + (idx % 3) * 4),
      opacity: idx % 5 === 0 ? 0.78 : 0.52 + (idx % 3) * 0.16,
      isIcon: idx % 5 === 0,
    }));
  }, []);

  if (!showSnowfall) {
    return null;
  }

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setContainerSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    }
  };

  const fallDistance = Math.max(100, containerSize.height - bottomInset + 6);
  const w = containerSize.width;

  // Natural, organic pine cluster (~26px max height), inset from both outer edges
  const backTrees = [
    { x: w * 0.16, scale: 0.84 },
    { x: w * 0.31, scale: 0.68 },
    { x: w * 0.57, scale: 0.78 },
    { x: w * 0.69, scale: 0.88 },
  ];

  const frontTrees = [
    { x: w * 0.14, scale: 0.82, hero: false },
    { x: w * 0.23, scale: 0.96, hero: false },
    { x: w * 0.43, scale: 0.74, hero: false },
    { x: w * 0.63, scale: 0.86, hero: false },
    { x: w * 0.75, scale: 1.04, hero: true },
    { x: w * 0.83, scale: 0.80, hero: false },
  ];

  const renderPinePaths = (cx: number, s: number, base: number) => {
    const tier1 = `M ${cx} ${base - 30 * s} Q ${cx - 4.4 * s} ${base - 22 * s} ${cx - 8.8 * s} ${base - 17 * s} Q ${cx} ${base - 18.8 * s} ${cx + 8.8 * s} ${base - 17 * s} Q ${cx + 4.4 * s} ${base - 22 * s} ${cx} ${base - 30 * s} Z`;
    const tier2 = `M ${cx} ${base - 22 * s} Q ${cx - 6.4 * s} ${base - 14.5 * s} ${cx - 12.4 * s} ${base - 9.5 * s} Q ${cx} ${base - 11.2 * s} ${cx + 12.4 * s} ${base - 9.5 * s} Q ${cx + 6.4 * s} ${base - 14.5 * s} ${cx} ${base - 22 * s} Z`;
    const tier3 = `M ${cx} ${base - 14.5 * s} Q ${cx - 8.4 * s} ${base - 6.2 * s} ${cx - 16 * s} ${base - 1.5 * s} Q ${cx} ${base - 2.8 * s} ${cx + 16 * s} ${base - 1.5 * s} Q ${cx + 8.4 * s} ${base - 6.2 * s} ${cx} ${base - 14.5 * s} Z`;
    const snowTip = `M ${cx} ${base - 30 * s} Q ${cx - 2.2 * s} ${base - 25.5 * s} ${cx - 4.4 * s} ${base - 23 * s} Q ${cx} ${base - 24.2 * s} ${cx + 4.4 * s} ${base - 23 * s} Q ${cx + 2.2 * s} ${base - 25.5 * s} ${cx} ${base - 30 * s} Z`;
    return { tier1, tier2, tier3, snowTip };
  };

  return (
    <View style={styles.overlay} pointerEvents="none" onLayout={handleLayout}>
      {/* Natural organic Christmas pine cluster along the bottom edge of the header */}
      <View style={[styles.treeRowWrap, { bottom: Math.max(0, bottomInset - 2) }]}>
        <Svg width={w} height={34} viewBox={`0 0 ${w} 34`}>
          <Defs>
            <SvgLinearGradient id="backPineGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor="#1B564A" stopOpacity="0.65" />
              <Stop offset="100%" stopColor="#0C2B27" stopOpacity="0.88" />
            </SvgLinearGradient>
            <SvgLinearGradient id="frontPineGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor="#34D399" stopOpacity="0.92" />
              <Stop offset="50%" stopColor="#15803D" stopOpacity="0.95" />
              <Stop offset="100%" stopColor="#0B3326" stopOpacity="0.98" />
            </SvgLinearGradient>
          </Defs>

          {backTrees.map((t, idx) => {
            const { tier1, tier2, tier3 } = renderPinePaths(t.x, t.scale, 34);
            return (
              <React.Fragment key={`back-${idx}`}>
                <Path d={tier3} fill="url(#backPineGrad)" />
                <Path d={tier2} fill="url(#backPineGrad)" />
                <Path d={tier1} fill="url(#backPineGrad)" />
              </React.Fragment>
            );
          })}

          {frontTrees.map((t, idx) => {
            const s = t.scale;
            const cx = t.x;
            const base = 34;
            const { tier1, tier2, tier3, snowTip } = renderPinePaths(cx, s, base);
            return (
              <React.Fragment key={`front-${idx}`}>
                <Path d={tier3} fill="url(#frontPineGrad)" />
                <Path d={tier2} fill="url(#frontPineGrad)" />
                <Path d={tier1} fill="url(#frontPineGrad)" />
                <Path d={snowTip} fill="rgba(255, 255, 255, 0.78)" />
                {t.hero && (
                  <>
                    <Circle cx={cx} cy={base - 31 * s} r={3.6} fill="rgba(253, 224, 71, 0.35)" />
                    <Circle cx={cx} cy={base - 31 * s} r={1.6} fill="#FEF08A" />
                    <Circle cx={cx - 3.2 * s} cy={base - 16 * s} r={1.4} fill="#FB7185" />
                    <Circle cx={cx + 3.6 * s} cy={base - 11.5 * s} r={1.4} fill="#FDE047" />
                    <Circle cx={cx - 4.4 * s} cy={base - 7 * s} r={1.4} fill="#7DD3FC" />
                    <Circle cx={cx + 2.4 * s} cy={base - 6 * s} r={1.3} fill="#FB7185" />
                  </>
                )}
              </React.Fragment>
            );
          })}
        </Svg>
      </View>

      {flakes.map((flake) => (
        <SnowflakeItem
          key={flake.id}
          flake={flake}
          containerWidth={w}
          fallDistance={fallDistance}
        />
      ))}
    </View>
  );
}

function SnowflakeItem({
  flake,
  containerWidth,
  fallDistance,
}: {
  flake: SnowflakeSpec;
  containerWidth: number;
  fallDistance: number;
}) {
  const progress = useRef(new Animated.Value(flake.initialPhase)).current;

  useEffect(() => {
    let cancelled = false;
    let loopAnim: Animated.CompositeAnimation | null = null;

    progress.setValue(flake.initialPhase);
    const remainingDuration = Math.max(100, Math.round((1 - flake.initialPhase) * flake.duration));

    const firstPass = Animated.timing(progress, {
      toValue: 1,
      duration: remainingDuration,
      easing: Easing.linear,
      useNativeDriver: true,
    });

    firstPass.start(({ finished }) => {
      if (!finished || cancelled) return;
      progress.setValue(0);
      loopAnim = Animated.loop(
        Animated.timing(progress, {
          toValue: 1,
          duration: flake.duration,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      );
      loopAnim.start();
    });

    return () => {
      cancelled = true;
      firstPass.stop();
      loopAnim?.stop();
    };
  }, [flake.duration, flake.initialPhase, progress]);

  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-14, fallDistance],
  });

  const translateX = progress.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 1],
    outputRange: [0, flake.driftX, 0, -flake.driftX, 0],
  });

  const opacity = progress.interpolate({
    inputRange: [0, 0.1, 0.86, 1],
    outputRange: [0, flake.opacity, flake.opacity, 0],
  });

  return (
    <Animated.View
      style={[
        styles.flakeContainer,
        {
          left: Math.round(flake.xRatio * containerWidth),
          opacity,
          transform: [{ translateY }, { translateX }],
        },
      ]}
    >
      {flake.isIcon ? (
        <MaterialCommunityIcons
          name="snowflake"
          size={flake.size}
          color="#FFFFFF"
        />
      ) : (
        <View
          style={{
            width: flake.size,
            height: flake.size,
            borderRadius: flake.size / 2,
            backgroundColor: '#FFFFFF',
          }}
        />
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
  },
  flakeContainer: {
    position: 'absolute',
    top: 0,
  },
  treeRowWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 34,
  },
});
