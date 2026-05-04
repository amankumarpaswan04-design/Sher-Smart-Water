import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Switch,
  Platform,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Sunrise, Sun, Moon } from 'lucide-react-native';
import { colors, fonts, radii, spacing } from '../theme';

export type ScheduleSlot = 'morning' | 'afternoon' | 'evening';

type Props = {
  slot: ScheduleSlot;
  enabled: boolean;
  time: string; // HH:MM
  onToggle: (enabled: boolean) => void;
  onTimeChange: (time: string) => void;
};

const META: Record<
  ScheduleSlot,
  { title: string; subtitle: string; Icon: any; defaultTime: string }
> = {
  morning: {
    title: 'Morning',
    subtitle: 'Start the day',
    Icon: Sunrise,
    defaultTime: '06:30',
  },
  afternoon: {
    title: 'Afternoon',
    subtitle: 'Midday refresh',
    Icon: Sun,
    defaultTime: '13:00',
  },
  evening: {
    title: 'Evening',
    subtitle: 'Night top-up',
    Icon: Moon,
    defaultTime: '19:00',
  },
};

function parseTime(t: string): Date {
  const [h, m] = (t || '00:00').split(':').map((x) => parseInt(x, 10) || 0);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d;
}

function fmt(d: Date): string {
  const h = d.getHours().toString().padStart(2, '0');
  const m = d.getMinutes().toString().padStart(2, '0');
  return `${h}:${m}`;
}

function display(t: string): string {
  const [h, m] = (t || '00:00').split(':').map((x) => parseInt(x, 10) || 0);
  const period = h >= 12 ? 'PM' : 'AM';
  const hh = ((h + 11) % 12) + 1;
  return `${hh.toString().padStart(2, '0')}:${m
    .toString()
    .padStart(2, '0')} ${period}`;
}

export default function ScheduleCard({
  slot,
  enabled,
  time,
  onToggle,
  onTimeChange,
}: Props) {
  const meta = META[slot];
  const [showPicker, setShowPicker] = useState(false);
  const Icon = meta.Icon;
  const safeTime = time || meta.defaultTime;

  return (
    <View style={[styles.card, enabled && styles.cardActive]} testID={`schedule-card-${slot}`}>
      <View style={styles.topRow}>
        <View style={[styles.iconWrap, enabled && styles.iconWrapActive]}>
          <Icon size={22} color={enabled ? colors.bg : colors.gold} />
        </View>
        <View style={styles.titleCol}>
          <Text style={styles.title}>{meta.title}</Text>
          <Text style={styles.subtitle}>{meta.subtitle}</Text>
        </View>
        <Switch
          testID={`schedule-toggle-${slot}`}
          value={enabled}
          onValueChange={onToggle}
          trackColor={{ false: '#2a2a2a', true: colors.gold }}
          thumbColor={enabled ? '#fff' : '#666'}
        />
      </View>

      <Pressable
        testID={`schedule-time-${slot}`}
        onPress={() => setShowPicker(true)}
        style={styles.timeRow}
      >
        <Text style={styles.timeLabel}>RUN AT</Text>
        <Text style={[styles.timeText, !enabled && { color: colors.textMuted }]}>
          {display(safeTime)}
        </Text>
      </Pressable>

      {showPicker && (
        <DateTimePicker
          value={parseTime(safeTime)}
          mode="time"
          is24Hour={false}
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          themeVariant="dark"
          onChange={(_event, date) => {
            setShowPicker(Platform.OS === 'ios');
            if (date) onTimeChange(fmt(date));
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  cardActive: {
    borderColor: colors.gold,
    shadowColor: colors.gold,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 6,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1A1A1A',
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  iconWrapActive: {
    backgroundColor: colors.gold,
    borderColor: colors.gold,
  },
  titleCol: { flex: 1 },
  title: { ...fonts.h3, color: colors.textMain },
  subtitle: { ...fonts.small, color: colors.textMuted, marginTop: 2 },
  timeRow: {
    marginTop: 16,
    paddingVertical: 14,
    paddingHorizontal: 18,
    backgroundColor: '#0F0F0F',
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: 'rgba(212,175,55,0.1)',
  },
  timeLabel: {
    ...fonts.label,
    color: colors.textMuted,
  },
  timeText: {
    ...fonts.h3,
    fontFamily: 'PlayfairDisplay_700Bold',
    color: colors.gold,
  },
});
