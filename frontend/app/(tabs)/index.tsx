import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Droplet, Zap } from 'lucide-react-native';
import WaterTank3D from '../../src/components/WaterTank3D';
import MotorButton from '../../src/components/MotorButton';
import ConnectionBadge, { ConnMode } from '../../src/components/ConnectionBadge';
import Card from '../../src/components/Card';
import { colors, fonts, spacing } from '../../src/theme';
import {
  subscribe,
  writeValue,
  updateValues,
  DeviceState,
} from '../../src/lib/firebase';
import { initBle, isBleSupported } from '../../src/lib/ble';

export default function Dashboard() {
  const [state, setState] = useState<DeviceState>({
    waterLevel: 0,
    motorControl: false,
    autoCut: true,
    dryRun: false,
  });
  const [connected, setConnected] = useState<ConnMode>('offline');
  const [refreshing, setRefreshing] = useState(false);
  const writeLock = useRef(false);

  useEffect(() => {
    initBle();
    const unsub = subscribe(
      '/',
      (val) => {
        if (val && typeof val === 'object') {
          setState((prev) => ({
            ...prev,
            waterLevel: Number(val.waterLevel ?? prev.waterLevel) || 0,
            motorControl: !!val.motorControl,
            autoCut: val.autoCut !== undefined ? !!val.autoCut : prev.autoCut,
            dryRun: !!val.dryRun,
            schedules: val.schedules || prev.schedules,
            update_URL: val.update_URL,
            wifi: val.wifi,
          }));
        }
        setConnected(isBleSupported() ? 'ble' : 'firebase');
      },
      (e) => {
        console.log('Firebase subscribe error', e);
        setConnected('offline');
      },
    );
    return () => {
      try { unsub(); } catch (e) { /* noop */ }
    };
  }, []);

  const onToggleMotor = async (next: boolean) => {
    if (writeLock.current) return;
    writeLock.current = true;
    setState((s) => ({ ...s, motorControl: next }));
    try {
      await writeValue('/motorControl', next);
    } catch (e: any) {
      Alert.alert('Connection Error', 'Could not reach the device. Try again.');
      setState((s) => ({ ...s, motorControl: !next }));
    } finally {
      writeLock.current = false;
    }
  };

  const protectionSummary = useMemo(() => {
    const parts: string[] = [];
    if (state.autoCut) parts.push('Auto-Cut');
    if (state.dryRun) parts.push('Dry Run');
    return parts.length ? parts.join(' • ') : 'No active protection';
  }, [state.autoCut, state.dryRun]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await updateValues('/', { ping: Date.now() });
    } catch (e) { /* noop */ }
    setTimeout(() => setRefreshing(false), 600);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.gold}
          />
        }
      >
        <View style={styles.header}>
          <View>
            <Text style={styles.brand}>Sher Smart Water</Text>
            <Text style={styles.brandSub}>Premium Water Automation</Text>
          </View>
          <ConnectionBadge mode={connected} />
        </View>

        <View style={styles.tankWrap}>
          <WaterTank3D level={state.waterLevel} />
        </View>

        <View style={styles.statsRow}>
          <Card style={styles.statCard}>
            <Droplet size={18} color={colors.gold} />
            <Text style={styles.statValue} testID="stat-level">
              {Math.round(state.waterLevel)}%
            </Text>
            <Text style={styles.statLabel}>Tank Level</Text>
          </Card>
          <Card style={styles.statCard}>
            <Zap size={18} color={state.motorControl ? colors.gold : colors.textMuted} />
            <Text
              style={[
                styles.statValue,
                { color: state.motorControl ? colors.gold : colors.textMain },
              ]}
              testID="stat-motor"
            >
              {state.motorControl ? 'ON' : 'OFF'}
            </Text>
            <Text style={styles.statLabel}>Motor Status</Text>
          </Card>
        </View>

        <Card style={styles.controlCard} testID="motor-control-card">
          <Text style={styles.cardLabel}>Manual Control</Text>
          <Text style={styles.cardTitle}>Tap to Run Motor</Text>
          <View style={styles.motorWrap}>
            <MotorButton isOn={state.motorControl} onToggle={onToggleMotor} />
          </View>
          <Text style={styles.protectionText} testID="protection-summary">
            {protectionSummary}
          </Text>
        </Card>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  brand: { ...fonts.h2, color: colors.textMain },
  brandSub: {
    ...fonts.small,
    color: colors.textMuted,
    marginTop: 2,
    letterSpacing: 1,
  },
  tankWrap: {
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  statsRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  statCard: {
    flex: 1,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    alignItems: 'flex-start',
    gap: 6,
  },
  statValue: { ...fonts.h2, color: colors.textMain },
  statLabel: { ...fonts.label, color: colors.textMuted },
  controlCard: { marginTop: spacing.sm, alignItems: 'center' },
  cardLabel: { ...fonts.label, color: colors.textMuted, alignSelf: 'flex-start' },
  cardTitle: {
    ...fonts.h3,
    color: colors.textMain,
    marginTop: 4,
    alignSelf: 'flex-start',
  },
  motorWrap: { marginTop: spacing.md, marginBottom: spacing.sm },
  protectionText: {
    ...fonts.small,
    color: colors.gold,
    marginTop: spacing.sm,
  },
});
