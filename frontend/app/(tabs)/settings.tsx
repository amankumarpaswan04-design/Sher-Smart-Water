import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Alert,
  ActivityIndicator,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ShieldCheck,
  Droplets,
  Download,
  Clock as ClockIcon,
  Cpu,
} from 'lucide-react-native';
import Card from '../../src/components/Card';
import ToggleRow from '../../src/components/ToggleRow';
import { colors, fonts, spacing } from '../../src/theme';
import {
  subscribe,
  updateValues,
  writeValue,
  DeviceState,
} from '../../src/lib/firebase';

export default function SettingsScreen() {
  const [state, setState] = useState<Partial<DeviceState>>({
    autoCut: true,
    dryRun: false,
    update_URL: '',
  });
  const [otaUrl, setOtaUrl] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<number | undefined>(undefined);

  useEffect(() => {
    const unsub = subscribe('/', (val) => {
      if (!val) return;
      setState((prev) => ({
        ...prev,
        autoCut: val.autoCut !== undefined ? !!val.autoCut : prev.autoCut,
        dryRun: !!val.dryRun,
        update_URL: val.update_URL || prev.update_URL,
      }));
      if (val.update_URL) setOtaUrl(val.update_URL);
      if (val.rtc_sync) setLastSync(val.rtc_sync);
    });
    return () => { try { unsub(); } catch (e) { /* noop */ } };
  }, []);

  const setToggle = async (key: 'autoCut' | 'dryRun', v: boolean) => {
    setState((s) => ({ ...s, [key]: v }));
    try {
      await writeValue(`/${key}`, v);
    } catch (e) { /* noop */ }
  };

  const triggerOTA = async () => {
    if (!otaUrl) {
      Alert.alert('OTA URL required', 'Enter the firmware URL to flash.');
      return;
    }
    setBusy('ota');
    try {
      await updateValues('/', {
        update_URL: otaUrl,
        ota_request: Date.now(),
      });
      Alert.alert('OTA Initiated', 'Device will fetch firmware on next check.');
    } catch (e: any) {
      Alert.alert('Failed', String(e?.message ?? e));
    } finally {
      setBusy(null);
    }
  };

  const syncRtc = async () => {
    setBusy('rtc');
    try {
      const now = Math.floor(Date.now() / 1000);
      await updateValues('/', { rtc_sync: now });
      setLastSync(now);
      Alert.alert('Time Synced', 'ESP32 clock will update on next handshake.');
    } catch (e: any) {
      Alert.alert('Failed', String(e?.message ?? e));
    } finally {
      setBusy(null);
    }
  };

  const fmtSync = lastSync
    ? new Date(lastSync * 1000).toLocaleString()
    : 'Never';

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={styles.label}>System</Text>
          <Text style={styles.title}>Settings</Text>
          <Text style={styles.subtitle}>
            Protection rules, OTA firmware updates, and RTC sync.
          </Text>
        </View>

        <Card testID="protection-card">
          <View style={styles.cardHeader}>
            <ShieldCheck size={20} color={colors.gold} />
            <Text style={styles.cardTitle}>Protection</Text>
          </View>
          <ToggleRow
            testID="auto-cut-toggle"
            title="Auto-Cut"
            description="Stop motor automatically when tank is full."
            value={!!state.autoCut}
            onChange={(v) => setToggle('autoCut', v)}
          />
          <View style={styles.divider} />
          <ToggleRow
            testID="dry-run-toggle"
            title="Dry-Run Protection"
            description="Cut power if pump runs without water."
            value={!!state.dryRun}
            onChange={(v) => setToggle('dryRun', v)}
          />
        </Card>

        <Card style={{ marginTop: spacing.md }} testID="ota-card">
          <View style={styles.cardHeader}>
            <Download size={20} color={colors.gold} />
            <Text style={styles.cardTitle}>OTA Firmware Update</Text>
          </View>
          <Text style={styles.inputLabel}>Firmware URL</Text>
          <TextInput
            testID="ota-url-input"
            value={otaUrl}
            onChangeText={setOtaUrl}
            placeholder="https://example.com/firmware.bin"
            placeholderTextColor={colors.textDim}
            style={styles.input}
            autoCapitalize="none"
          />
          <Pressable
            testID="ota-trigger-button"
            onPress={triggerOTA}
            disabled={busy === 'ota'}
            style={({ pressed }) => [
              styles.primaryBtn,
              pressed && { opacity: 0.85 },
              busy === 'ota' && { opacity: 0.6 },
            ]}
          >
            {busy === 'ota' ? (
              <ActivityIndicator color={colors.bg} />
            ) : (
              <>
                <Download size={18} color={colors.bg} />
                <Text style={styles.primaryBtnText}>Push Update</Text>
              </>
            )}
          </Pressable>
        </Card>

        <Card style={{ marginTop: spacing.md }} testID="rtc-card">
          <View style={styles.cardHeader}>
            <ClockIcon size={20} color={colors.gold} />
            <Text style={styles.cardTitle}>RTC Time Sync</Text>
          </View>
          <Text style={styles.helper}>
            Last sync:{' '}
            <Text style={{ color: colors.gold }} testID="last-sync-text">
              {fmtSync}
            </Text>
          </Text>
          <Pressable
            testID="rtc-sync-button"
            onPress={syncRtc}
            disabled={busy === 'rtc'}
            style={({ pressed }) => [
              styles.outlineBtn,
              pressed && { opacity: 0.8 },
              busy === 'rtc' && { opacity: 0.6 },
            ]}
          >
            {busy === 'rtc' ? (
              <ActivityIndicator color={colors.gold} />
            ) : (
              <>
                <Cpu size={18} color={colors.gold} />
                <Text style={styles.outlineBtnText}>Sync Now</Text>
              </>
            )}
          </Pressable>
        </Card>

        <View style={styles.footer}>
          <Droplets size={16} color={colors.gold} />
          <Text style={styles.footerText}>Sher Smart Water v1.0.0</Text>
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
  header: { marginBottom: spacing.md },
  label: { ...fonts.label, color: colors.gold },
  title: { ...fonts.h1, color: colors.textMain, marginTop: 4 },
  subtitle: { ...fonts.body, color: colors.textMuted, marginTop: 6 },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  cardTitle: { ...fonts.h3, color: colors.textMain },
  divider: {
    height: 1,
    backgroundColor: colors.borderSubtle,
    marginVertical: 8,
  },
  helper: { ...fonts.small, color: colors.textMuted, marginBottom: 12 },
  inputLabel: {
    ...fonts.label,
    color: colors.textMuted,
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#101010',
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.textMain,
    fontFamily: 'Manrope_500Medium',
    fontSize: 15,
    marginBottom: spacing.md,
  },
  primaryBtn: {
    backgroundColor: colors.gold,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtnText: { ...fonts.bodyBold, color: colors.bg },
  outlineBtn: {
    borderWidth: 1.5,
    borderColor: colors.gold,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 10,
    backgroundColor: 'transparent',
  },
  outlineBtnText: { ...fonts.bodyBold, color: colors.gold },
  footer: {
    marginTop: spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  footerText: { ...fonts.small, color: colors.textMuted },
});
