import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ScheduleCard, { ScheduleSlot } from '../../src/components/ScheduleCard';
import { colors, fonts, spacing } from '../../src/theme';
import { subscribe, updateValues, Schedule } from '../../src/lib/firebase';

const SLOTS: ScheduleSlot[] = ['morning', 'afternoon', 'evening'];
const DEFAULT_TIMES: Record<ScheduleSlot, string> = {
  morning: '06:30',
  afternoon: '13:00',
  evening: '19:00',
};

export default function ScheduleScreen() {
  const [schedules, setSchedules] = useState<Record<ScheduleSlot, Schedule>>({
    morning: { enabled: false, time: DEFAULT_TIMES.morning },
    afternoon: { enabled: false, time: DEFAULT_TIMES.afternoon },
    evening: { enabled: false, time: DEFAULT_TIMES.evening },
  });

  useEffect(() => {
    const unsub = subscribe('/schedules', (val) => {
      if (val && typeof val === 'object') {
        setSchedules((prev) => ({
          morning: {
            enabled: !!val.morning?.enabled,
            time: val.morning?.time || prev.morning.time,
          },
          afternoon: {
            enabled: !!val.afternoon?.enabled,
            time: val.afternoon?.time || prev.afternoon.time,
          },
          evening: {
            enabled: !!val.evening?.enabled,
            time: val.evening?.time || prev.evening.time,
          },
        }));
      }
    });
    return () => {
      try { unsub(); } catch (e) { /* noop */ }
    };
  }, []);

  const updateSlot = async (slot: ScheduleSlot, patch: Partial<Schedule>) => {
    setSchedules((prev) => ({ ...prev, [slot]: { ...prev[slot], ...patch } }));
    try {
      await updateValues(`/schedules/${slot}`, patch as any);
    } catch (e) { /* noop */ }
  };

  const activeCount = SLOTS.filter((s) => schedules[s].enabled).length;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={styles.label}>Triple Schedule</Text>
          <Text style={styles.title}>Daily Routines</Text>
          <Text style={styles.subtitle} testID="active-count">
            {activeCount} of 3 active
          </Text>
        </View>

        {SLOTS.map((slot) => (
          <ScheduleCard
            key={slot}
            slot={slot}
            enabled={schedules[slot].enabled}
            time={schedules[slot].time}
            onToggle={(v) => updateSlot(slot, { enabled: v })}
            onTimeChange={(t) => updateSlot(slot, { time: t })}
          />
        ))}

        <View style={styles.note} testID="schedule-info">
          <Text style={styles.noteText}>
            Schedules sync to your ESP32 via Firebase. Times use device local clock.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  scroll: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    paddingTop: spacing.md,
  },
  header: { marginBottom: spacing.lg },
  label: { ...fonts.label, color: colors.gold },
  title: { ...fonts.h1, color: colors.textMain, marginTop: 4 },
  subtitle: { ...fonts.body, color: colors.textMuted, marginTop: 6 },
  note: {
    marginTop: spacing.md,
    backgroundColor: '#101010',
    borderRadius: 12,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: 'rgba(212,175,55,0.1)',
  },
  noteText: { ...fonts.small, color: colors.textMuted, lineHeight: 20 },
});
