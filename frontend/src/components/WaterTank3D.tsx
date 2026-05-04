import React, { useEffect } from 'react';
import { View, StyleSheet, Text } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withRepeat,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Stop, Rect, Path } from 'react-native-svg';
import { colors, fonts } from '../theme';

const TANK_WIDTH = 140;
const TANK_HEIGHT = 320;

type Props = { level: number };

export default function WaterTank3D({ level }: Props) {
  const safe = Math.max(0, Math.min(100, Number(level) || 0));
  const fill = useSharedValue(0);
  const wave = useSharedValue(0);

  useEffect(() => {
    fill.value = withSpring(safe, { damping: 14, stiffness: 80 });
  }, [safe, fill]);

  useEffect(() => {
    wave.value = withRepeat(
      withTiming(1, { duration: 2400, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
  }, [wave]);

  const fillStyle = useAnimatedStyle(() => ({
    height: `${fill.value}%`,
  }));

  const waveStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -6 + wave.value * 12 }],
  }));

  const shimmerStyle = useAnimatedStyle(() => ({
    opacity: 0.3 + wave.value * 0.4,
  }));

  return (
    <View style={styles.wrap} testID="water-tank-container">
      {/* Outer glow */}
      <View style={styles.glow} />
      {/* Tank body */}
      <View style={styles.tank}>
        {/* Fill */}
        <Animated.View style={[styles.fillContainer, fillStyle]}>
          <Svg
            width={TANK_WIDTH - 8}
            height="100%"
            style={StyleSheet.absoluteFill}
          >
            <Defs>
              <LinearGradient id="g" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={colors.gold} stopOpacity="1" />
                <Stop offset="1" stopColor={colors.goldDark} stopOpacity="1" />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#g)" />
          </Svg>
          {/* Shimmer */}
          <Animated.View style={[styles.shimmer, shimmerStyle]} />
          {/* Wave top */}
          <Animated.View style={[styles.waveTop, waveStyle]}>
            <Svg width="200" height="14" viewBox="0 0 200 14">
              <Path
                d="M0,7 Q25,0 50,7 T100,7 T150,7 T200,7 V14 H0 Z"
                fill={colors.gold}
              />
            </Svg>
          </Animated.View>
        </Animated.View>

        {/* Glass overlay highlights */}
        <View style={styles.highlight} pointerEvents="none" />
        <View style={styles.highlightInner} pointerEvents="none" />

        {/* Tick marks */}
        {[25, 50, 75].map((t) => (
          <View key={t} style={[styles.tick, { bottom: `${t}%` }]} />
        ))}

        {/* Level Text */}
        <View style={styles.levelTextContainer} pointerEvents="none">
          <Text testID="water-level-text" style={styles.levelText}>
            {Math.round(safe)}%
          </Text>
          <Text style={styles.levelLabel}>WATER LEVEL</Text>
        </View>
      </View>

      {/* Base */}
      <View style={styles.base} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  glow: {
    position: 'absolute',
    width: TANK_WIDTH + 80,
    height: TANK_HEIGHT + 40,
    borderRadius: 200,
    backgroundColor: colors.goldGlow,
    opacity: 0.18,
    top: 0,
  },
  tank: {
    width: TANK_WIDTH,
    height: TANK_HEIGHT,
    borderRadius: TANK_WIDTH / 2,
    backgroundColor: '#101010',
    borderWidth: 1.5,
    borderColor: colors.borderSubtle,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  fillContainer: {
    width: '100%',
    overflow: 'hidden',
  },
  shimmer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  waveTop: {
    position: 'absolute',
    top: -8,
    left: -20,
    right: -20,
  },
  highlight: {
    position: 'absolute',
    left: 14,
    top: 16,
    width: 14,
    height: TANK_HEIGHT - 40,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  highlightInner: {
    position: 'absolute',
    right: 22,
    top: 30,
    width: 4,
    height: TANK_HEIGHT - 70,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  tick: {
    position: 'absolute',
    right: -2,
    width: 10,
    height: 1.5,
    backgroundColor: colors.borderSubtle,
  },
  levelTextContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelText: {
    ...fonts.h1,
    color: colors.textMain,
    textShadowColor: '#000',
    textShadowRadius: 4,
  },
  levelLabel: {
    ...fonts.label,
    color: colors.textMain,
    marginTop: 4,
    textShadowColor: '#000',
    textShadowRadius: 4,
  },
  base: {
    width: TANK_WIDTH + 30,
    height: 14,
    backgroundColor: '#0F0F0F',
    borderRadius: 6,
    marginTop: -6,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
});
