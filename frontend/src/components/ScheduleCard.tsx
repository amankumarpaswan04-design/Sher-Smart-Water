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
import { Sunrise, Sun, Moon, ArrowRight } from 'lucide-react-native';
import { colors, fonts, radii, spacing } from '../theme';

export type ScheduleSlot = 'morning' | 'afternoon' | 'evening';

type Props = {
  slot: ScheduleSlot;
  enabled: boolean;
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  onToggle: (enabled: boolean) => void;
  onStartChange: (time: string) => void;
  onEndChange: (time: string) => void;
};

const META: Record<
  ScheduleSlot,
  { title: string; subtitle: string; Icon: any; defaultStart: string; defaultEnd: string }
> = {
  morning: {
    title: 'Morning',
    subtitle: 'Start the day',
    Icon: Sunrise,
    defaultStart: '06:30',
    defaultEnd: '07:00',
  },
  afternoon: {
    title: 'Afternoon',
    subtitle: 'Midday refresh',
    Icon: Sun,
    defaultStart: '13:00',
    defaultEnd: '13:30',
  },
  evening: {
    title: 'Evening',
    subtitle: 'Night top-up',
    Icon: Moon,
    defaultStart: '19:00',
    defaultEnd: '19:30',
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

function minutesBetween(start: string, end: string): number {
  const [sh, sm] = start.split(':').map((x) => parseInt(x, 10) || 0);
  const [eh, em] = end.split(':').map((x) => parseInt(x, 10) || 0);
  let diff = eh * 60 + em - (sh * 60 + sm);
  if (diff <= 0) diff += 24 * 60; // overnight wrap
  return diff;
}

function durationLabel(start: string, end: string): string {
  const mins = minutesBetween(start, end);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export default function ScheduleCard({
  slot,
  enabled,
  startTime,
  endTime,
  onToggle,
  onStartChange,
  onEndChange,
}: Props) {
  const meta = META[slot];
  const [picker, setPicker] = useState<null | 'start' | 'end'>(null);
  const Icon = meta.Icon;
  const safeStart = startTime || meta.defaultStart;
  const safeEnd = endTime || meta.defaultEnd;

  return (
    <View
      style={[styles.card, enabled && styles.cardActive]}
      testID={`schedule-card-${slot}`}
    >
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

      <View style={styles.timeRow}>
        <Pressable
          testID={`schedule-start-${slot}`}
          onPress={() => setPicker('start')}
          style={styles.timeBox}
        >
          <Text style={styles.timeLabel}>START</Text>
          <Text style={[styles.timeText, !enabled && { color: colors.textMuted }]}>
            {display(safeStart)}
          </Text>
        </Pressable>

        <ArrowRight size={18} color={colors.textMuted} />

        <Pressable
          testID={`schedule-end-${slot}`}
          onPress={() => setPicker('end')}
          style={styles.timeBox}
        >
          <Text style={styles.timeLabel}>STOP</Text>
          <Text style={[styles.timeText, !enabled && { color: colors.textMuted }]}>
            {display(safeEnd)}
          </Text>
        </Pressable>
      </View>

      <Text style={styles.durationText} testID={`schedule-duration-${slot}`}>
        Runs for {durationLabel(safeStart, safeEnd)}
      </Text>

      {picker !== null && (
        <DateTimePicker
          value={parseTime(picker === 'start' ? safeStart : safeEnd)}
          mode="time"
          is24Hour={false}
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          themeVariant="dark"
          onChange={(_event, date) => {
            const currentPicker = picker;
            setPicker(Platform.OS === 'ios' ? picker : null);
            if (date) {
              const next = fmt(date);
              if (currentPicker === 'start') onStartChange(next);
              else onEndChange(next);
            }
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  timeBox: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    backgroundColor: '#0F0F0F',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(212,175,55,0.1)',
    alignItems: 'flex-start',
  },
  timeLabel: {
    ...fonts.label,
    color: colors.textMuted,
    marginBottom: 4,
  },
  timeText: {
    fontFamily: 'PlayfairDisplay_700Bold',
    fontSize: 20,
    lineHeight: 26,
    color: colors.gold,
  },
  durationText: {
    ...fonts.small,
    color: colors.textMuted,
    marginTop: 10,
    textAlign: 'right',
  },
});
