import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Alert,
  Pressable,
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
import {
  initBle,
  onConnectionChange,
  onTelemetry,
  onError,
  writeMotorBle,
  getConnectedDeviceId,
  connectAndKeep,
} from '../../src/lib/ble';

export default function Dashboard() {
  const [state, setState] = useState<DeviceState>({
    waterLevel: 0,
    motorControl: false,
    autoCut: true,
    dryRun: false,
  });
  const [connected, setConnected] = useState<ConnMode>('offline');
  const [bleDeviceId, setBleDeviceId] = useState<string | null>(null);
  const [firebaseAlive, setFirebaseAlive] = useState(false);
  // Device (ESP32) online tracking via heartbeat freshness.
  // ESP32 firmware pushes /last_seen every 3s. If we don't see it change
  // for > 15s while phone can still reach Firebase, the device is offline.
  const [deviceLastSeenMs, setDeviceLastSeenMs] = useState<number>(0);
  const [deviceOnline, setDeviceOnline] = useState(false);
  const lastSeenRef = useRef<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [bleError, setBleError] = useState<string | null>(null);
  const [lastTelemetryMs, setLastTelemetryMs] = useState<number>(0);
  const writeLock = useRef(false);

  // Initialise BLE and listen for connection + errors
  useEffect(() => {
    initBle();
    const unsubConn = onConnectionChange((id) => setBleDeviceId(id));
    const unsubErr = onError((m) => setBleError(m));
    return () => { unsubConn(); unsubErr(); };
  }, []);

  // Listen for BLE telemetry (used when offline)
  useEffect(() => {
    const unsub = onTelemetry((t) => {
      setLastTelemetryMs(Date.now());
      setState((prev) => ({
        ...prev,
        waterLevel: t.level ?? prev.waterLevel,
        motorControl: !!t.motor,
        autoCut: t.autoCut !== undefined ? !!t.autoCut : prev.autoCut,
        dryRun: !!t.dryRun,
      }));
    });
    return () => { unsub(); };
  }, []);

  // Firebase subscription (live cloud sync)
  useEffect(() => {
    const unsub = subscribe(
      '/',
      (val) => {
        setFirebaseAlive(true);
        if (val && typeof val === 'object') {
          // Detect ESP32 heartbeat freshness. Firmware pushes /last_seen
          // every ~3s. Two possible formats:
          //   (a) Legacy: millis()/1000 (small counter that only grows).
          //   (b) New:    epoch seconds (> 1_700_000_000).
          // For (b) we compare directly against wall clock. For (a) we only
          // trust a change since the previous read.
          const incoming =
            typeof val.last_seen === 'number'
              ? val.last_seen
              : typeof val.lastSeen === 'number'
              ? val.lastSeen
              : null;
          if (incoming !== null) {
            const isEpoch = incoming > 1_700_000_000;
            if (isEpoch) {
              // Trust absolute value; only mark fresh if <15s old.
              const ageSec = Date.now() / 1000 - incoming;
              if (ageSec < 15) setDeviceLastSeenMs(Date.now());
            } else if (
              lastSeenRef.current !== null &&
              incoming !== lastSeenRef.current
            ) {
              // Legacy: value must actually change between callbacks.
              setDeviceLastSeenMs(Date.now());
            }
            lastSeenRef.current = incoming;
          }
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
      },
      () => setFirebaseAlive(false),
    );
    return () => { try { unsub(); } catch (e) { /* noop */ } };
  }, []);

  // Poll device-online status every 2s based on heartbeat freshness.
  // Threshold: 15s (firmware pushes every 3s, so this allows ~5 misses).
  useEffect(() => {
    const HEARTBEAT_STALE_MS = 15000;
    const tick = () => {
      if (deviceLastSeenMs === 0) {
        setDeviceOnline(false);
        return;
      }
      const fresh = Date.now() - deviceLastSeenMs < HEARTBEAT_STALE_MS;
      setDeviceOnline(fresh);
    };
    tick();
    const id = setInterval(tick, 2000);
    return () => clearInterval(id);
  }, [deviceLastSeenMs]);

  // Connection mode priority: BLE > Firebase(device online) > Device offline > Offline
  useEffect(() => {
    if (bleDeviceId) setConnected('ble');
    else if (firebaseAlive && deviceOnline) setConnected('firebase');
    else if (firebaseAlive && !deviceOnline) setConnected('device_offline');
    else setConnected('offline');
  }, [firebaseAlive, bleDeviceId, deviceOnline]);

  const onToggleMotor = async (next: boolean) => {
    if (writeLock.current) return;
    writeLock.current = true;
    setState((s) => ({ ...s, motorControl: next }));

    // Send via BOTH channels — whichever reaches the ESP32 first wins.
    const promises: Promise<any>[] = [];
    if (firebaseAlive) {
      promises.push(
        writeValue('/motorControl', next).catch((e) => {
          console.log('Firebase motor write failed', e);
          return null;
        }),
      );
    }
    if (getConnectedDeviceId()) {
      promises.push(writeMotorBle(next));
    }

    if (promises.length === 0) {
      Alert.alert(
        'No connection',
        'Phone not connected to ESP32 via Cloud or Bluetooth. Try reconnecting from Network tab.',
      );
      setState((s) => ({ ...s, motorControl: !next }));
    } else {
      try {
        await Promise.allSettled(promises);
      } catch (e) { /* noop */ }
    }
    writeLock.current = false;
  };

  const protectionSummary = useMemo(() => {
    const parts: string[] = [];
    if (state.autoCut) parts.push('Auto-Cut');
    if (state.dryRun) parts.push('Dry Run');
    return parts.length ? parts.join(' • ') : 'No active protection';
  }, [state.autoCut, state.dryRun]);

  const onRefresh = async () => {
    setRefreshing(true);
    try { await updateValues('/', { ping: Date.now() }); } catch (e) { /* noop */ }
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

        <Card style={styles.modeCard} testID="control-mode-card">
          <Text style={styles.cardLabel}>Active control channels</Text>
          <View style={styles.modeRow}>
            <View style={styles.dotRow}>
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor:
                      firebaseAlive && deviceOnline
                        ? colors.success
                        : firebaseAlive
                        ? colors.danger
                        : colors.textDim,
                  },
                ]}
              />
              <Text style={styles.modeText}>Device (Cloud)</Text>
            </View>
            <Text style={styles.modeBadge} testID="cloud-status-text">
              {firebaseAlive && deviceOnline
                ? 'ONLINE'
                : firebaseAlive
                ? 'OFFLINE'
                : 'NO INTERNET'}
            </Text>
          </View>
          <View style={styles.modeRow}>
            <View style={styles.dotRow}>
              <View
                style={[
                  styles.dot,
                  { backgroundColor: bleDeviceId ? colors.gold : colors.textDim },
                ]}
              />
              <Text style={styles.modeText}>Bluetooth (Local)</Text>
            </View>
            <Text style={styles.modeBadge}>
              {bleDeviceId ? 'CONNECTED' : 'OFFLINE'}
            </Text>
          </View>
          {firebaseAlive && (
            <Text style={styles.hint} testID="cloud-last-seen">
              {deviceLastSeenMs
                ? `Device last seen: ${Math.round((Date.now() - deviceLastSeenMs) / 1000)}s ago`
                : 'Waiting for device heartbeat…'}
            </Text>
          )}
          {bleDeviceId && (
            <Text style={styles.hint} testID="ble-last-telemetry">
              {lastTelemetryMs
                ? `Last telemetry: ${Math.round((Date.now() - lastTelemetryMs) / 1000)}s ago`
                : 'Waiting for telemetry from ESP32…'}
            </Text>
          )}
          {bleError && (
            <Text style={styles.errorText} testID="ble-error-text">
              {bleError}
            </Text>
          )}
          {bleDeviceId && (
            <Pressable
              testID="ble-reconnect-button"
              onPress={async () => {
                const id = bleDeviceId;
                if (id) await connectAndKeep(id);
              }}
              style={({ pressed }) => [styles.reconnectBtn, pressed && { opacity: 0.8 }]}
            >
              <Text style={styles.reconnectBtnText}>Re-subscribe BLE</Text>
            </Pressable>
          )}
          <Text style={styles.hint}>
            Internet available toh cloud, warna BLE se control hoga.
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
  tankWrap: { alignItems: 'center', marginBottom: spacing.lg },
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
  modeCard: { marginTop: spacing.md },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(212,175,55,0.06)',
  },
  dotRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  modeText: { ...fonts.bodyMed, color: colors.textMain },
  modeBadge: {
    ...fonts.label,
    color: colors.textMuted,
  },
  hint: { ...fonts.small, color: colors.textDim, marginTop: 10 },
  errorText: {
    ...fonts.small,
    color: colors.danger,
    marginTop: 10,
    fontFamily: 'Manrope_600SemiBold',
  },
  reconnectBtn: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: colors.gold,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  reconnectBtnText: {
    ...fonts.bodyMed,
    color: colors.gold,
  },
});
