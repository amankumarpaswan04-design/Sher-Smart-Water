import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Bluetooth, Cloud, WifiOff } from 'lucide-react-native';
import { colors, fonts } from '../theme';

export type ConnMode = 'ble' | 'firebase' | 'device_offline' | 'offline';

export default function ConnectionBadge({ mode }: { mode: ConnMode }) {
  const map = {
    ble: { Icon: Bluetooth, text: 'BLE Connected', color: colors.gold },
    firebase: { Icon: Cloud, text: 'Cloud Connected', color: colors.success },
    device_offline: { Icon: WifiOff, text: 'Device Offline', color: colors.danger },
    offline: { Icon: WifiOff, text: 'Offline', color: colors.danger },
  } as const;
  const { Icon, text, color } = map[mode];
  return (
    <View
      testID="connection-badge"
      style={[styles.badge, { borderColor: color }]}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Icon size={14} color={color} />
      <Text style={[styles.text, { color }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 9999,
    borderWidth: 1,
    backgroundColor: 'rgba(20,20,20,0.8)',
    gap: 8,
    alignSelf: 'flex-start',
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  text: { ...fonts.small, fontFamily: 'Manrope_600SemiBold' },
});
