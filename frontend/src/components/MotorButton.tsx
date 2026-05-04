import React from 'react';
import { Pressable, StyleSheet, Text, View, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  withRepeat,
  Easing,
} from 'react-native-reanimated';
import { Power } from 'lucide-react-native';
import { colors, fonts } from '../theme';

type Props = {
  isOn: boolean;
  onToggle: (next: boolean) => void;
  disabled?: boolean;
};

export default function MotorButton({ isOn, onToggle, disabled }: Props) {
  const scale = useSharedValue(1);
  const pulse = useSharedValue(0);

  React.useEffect(() => {
    if (isOn) {
      pulse.value = withRepeat(
        withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.ease) }),
        -1,
        true,
      );
    } else {
      pulse.value = withTiming(0, { duration: 300 });
    }
  }, [isOn, pulse]);

  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const pulseStyle = useAnimatedStyle(() => ({
    opacity: 0.2 + pulse.value * 0.5,
    transform: [{ scale: 1 + pulse.value * 0.15 }],
  }));

  const handlePress = async () => {
    if (disabled) return;
    if (Platform.OS !== 'web') {
      try {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      } catch (e) { /* noop */ }
    }
    onToggle(!isOn);
  };

  return (
    <View style={styles.outerWrap}>
      {isOn && <Animated.View style={[styles.pulseRing, pulseStyle]} />}
      <Animated.View style={containerStyle}>
        <Pressable
          testID="motor-toggle-button"
          onPress={handlePress}
          onPressIn={() => {
            scale.value = withSpring(0.94, { damping: 12, stiffness: 220 });
          }}
          onPressOut={() => {
            scale.value = withSpring(1, { damping: 12, stiffness: 220 });
          }}
          disabled={disabled}
          style={[
            styles.button,
            isOn ? styles.buttonOn : styles.buttonOff,
            disabled && styles.disabled,
          ]}
        >
          <Power
            size={48}
            color={isOn ? colors.bg : colors.gold}
            strokeWidth={2.4}
          />
          <Text
            style={[
              styles.label,
              { color: isOn ? colors.bg : colors.textMuted },
            ]}
          >
            {isOn ? 'MOTOR ON' : 'MOTOR OFF'}
          </Text>
        </Pressable>
      </Animated.View>
      <Text style={styles.helperText} testID="motor-status-text">
        {isOn ? 'Tap to turn OFF' : 'Tap to turn ON'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  outerWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
  },
  pulseRing: {
    position: 'absolute',
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: colors.goldGlow,
    top: 0,
  },
  button: {
    width: 160,
    height: 160,
    borderRadius: 80,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  buttonOn: {
    backgroundColor: colors.gold,
    borderColor: colors.gold,
    shadowColor: colors.gold,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 30,
    elevation: 14,
  },
  buttonOff: {
    backgroundColor: '#141414',
    borderColor: colors.borderSubtle,
  },
  disabled: {
    opacity: 0.5,
  },
  label: {
    ...fonts.label,
    marginTop: 10,
  },
  helperText: {
    ...fonts.small,
    color: colors.textMuted,
    marginTop: 18,
  },
});
