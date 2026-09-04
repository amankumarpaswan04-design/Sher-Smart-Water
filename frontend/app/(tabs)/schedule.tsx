import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ScheduleCard, { ScheduleSlot } from '../../src/components/ScheduleCard';
import { colors, fonts, spacing } from '../../src/theme';
import { subscribe, updateValues, Schedule } from '../../src/lib/firebase';

const SLOTS: ScheduleSlot[] = ['morning', 'afternoon', 'evening'];
const DEFAULTS: Record<ScheduleSlot, { startTime: string; endTime: string }> = {
  morning: { startTime: '06:30', endTime: '07:00' },
  afternoon: { startTime: '13:00', endTime: '13:30' },
  evening: { startTime: '19:00', endTime: '19:30' },
};

export default function ScheduleScreen() {
  const [schedules, setSchedules] = useState<Record<ScheduleSlot, Schedule>>({
    morning: { enabled: false, ...DEFAULTS.morning },
    afternoon: { enabled: false, ...DEFAULTS.afternoon },
    evening: { enabled: false, ...DEFAULTS.evening },
  });

  useEffect(() => {
    const unsub = subscribe('/schedules', (val) => {
      if (val && typeof val === 'object') {
        setSchedules((prev) => {
          const next = { ...prev };
          (SLOTS as ScheduleSlot[]).forEach((s) => {
            const v = val[s] || {};
            next[s] = {
              enabled: !!v.enabled,
              // Backwards-compat: old `time` field is treated as startTime if present
              startTime: v.startTime || v.time || prev[s].startTime,
              endTime: v.endTime || prev[s].endTime,
            };
          });
          return next;
        });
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
            startTime={schedules[slot].startTime}
            endTime={schedules[slot].endTime}
            onToggle={(v) => updateSlot(slot, { enabled: v })}
            onStartChange={(t) => updateSlot(slot, { startTime: t })}
            onEndChange={(t) => updateSlot(slot, { endTime: t })}
          />
        ))}

        <View style={styles.note} testID="schedule-info">
          <Text style={styles.noteText}>
            Motor automatically turns ON at the start time and OFF at the stop time.
            Times use the device local clock. Auto-Cut and Dry-Run safety still apply.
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
