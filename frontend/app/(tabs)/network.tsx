import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  Pressable,
  ActivityIndicator,
  Alert,
  Platform,
  PermissionsAndroid,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Wifi, RefreshCw, Bluetooth, Lock, Send } from 'lucide-react-native';
import Card from '../../src/components/Card';
import { colors, fonts, spacing } from '../../src/theme';
import {
  initBle,
  isBleSupported,
  scanDevices,
  connectAndScanWifi,
  sendWifiCredentials,
  connectAndKeep,
  disconnect as bleDisconnect,
  onConnectionChange,
  BleNetwork,
} from '../../src/lib/ble';
import { updateValues, subscribe } from '../../src/lib/firebase';

type Device = { id: string; name: string | null; rssi: number | null };

export default function NetworkScreen() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [networks, setNetworks] = useState<BleNetwork[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanningWifi, setScanningWifi] = useState(false);
  const [connectedDevice, setConnectedDevice] = useState<Device | null>(null);
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [supported, setSupported] = useState(false);
  const [savedSsid, setSavedSsid] = useState<string>('');
  const [persistentBle, setPersistentBle] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    setSupported(initBle());
    const unsubFb = subscribe('/wifi', (val) => {
      if (val?.ssid) setSavedSsid(val.ssid);
    });
    const unsubConn = onConnectionChange((id) => setPersistentBle(id));
    return () => {
      try { unsubFb(); } catch (e) { /* noop */ }
      unsubConn();
    };
  }, []);

  const requestPerms = async () => {
    if (Platform.OS !== 'android') return true;
    try {
      const perms = [
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
      ];
      if (Platform.Version >= 31) {
        perms.push(PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN);
        perms.push(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
      }
      const result = await PermissionsAndroid.requestMultiple(perms);
      return Object.values(result).every((v) => v === 'granted');
    } catch (e) {
      return false;
    }
  };

  const startScan = async () => {
    if (scanning) return;
    const ok = await requestPerms();
    if (!ok && supported) {
      Alert.alert('Permission required', 'Bluetooth & Location permissions are needed.');
      return;
    }
    setDevices([]);
    setScanning(true);
    try {
      await scanDevices((d) => {
        setDevices((prev) => {
          if (prev.find((p) => p.id === d.id)) return prev;
          return [...prev, d];
        });
      }, 6000);
    } catch (e: any) {
      Alert.alert('Scan failed', String(e?.message ?? e));
    } finally {
      setScanning(false);
    }
  };

  const onPickDevice = async (d: Device) => {
    setConnectedDevice(d);
    setNetworks([]);
    setScanningWifi(true);
    await connectAndScanWifi(d.id, (n) => {
      setNetworks((prev) => (prev.find((p) => p.ssid === n.ssid) ? prev : [...prev, n]));
    });
    setTimeout(() => setScanningWifi(false), 2200);
  };

  const onSubmit = async () => {
    if (!ssid) {
      Alert.alert('Missing SSID', 'Enter or pick a network first.');
      return;
    }
    let success = true;
    if (connectedDevice) {
      success = await sendWifiCredentials(connectedDevice.id, ssid, password);
    }
    try {
      await updateValues('/wifi', { ssid, password });
    } catch (e) { /* noop */ }
    Alert.alert(
      success ? 'Sent' : 'Saved',
      success
        ? `WiFi credentials sent to ${connectedDevice?.name || 'device'}.`
        : 'Saved to cloud — device will sync when online.',
    );
    setPassword('');
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={styles.label}>Network Manager</Text>
          <Text style={styles.title}>Configure WiFi</Text>
          <Text style={styles.subtitle}>
            {supported
              ? 'Scan ESP32 devices over Bluetooth to provision WiFi.'
              : 'BLE works in compiled APK. Use cloud-save for now.'}
          </Text>
          {savedSsid ? (
            <Text style={styles.savedText} testID="current-ssid">
              Current SSID: <Text style={{ color: colors.gold }}>{savedSsid}</Text>
            </Text>
          ) : null}
        </View>

        <Card testID="ble-scan-card">
          <View style={styles.rowBetween}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Bluetooth size={20} color={colors.gold} />
              <Text style={styles.cardTitle}>Bluetooth Devices</Text>
            </View>
            <Pressable
              testID="ble-scan-button"
              onPress={startScan}
              disabled={scanning}
              style={({ pressed }) => [
                styles.iconBtn,
                pressed && { opacity: 0.7 },
              ]}
            >
              {scanning ? (
                <ActivityIndicator color={colors.gold} size="small" />
              ) : (
                <RefreshCw size={18} color={colors.gold} />
              )}
            </Pressable>
          </View>
          <Text style={styles.helper}>
            {scanning ? 'Scanning…' : devices.length === 0 ? 'No devices yet. Tap refresh.' : `${devices.length} device(s) found`}
          </Text>
          {devices.map((d) => (
            <Pressable
              key={d.id}
              testID={`ble-device-${d.id}`}
              onPress={() => onPickDevice(d)}
              style={[
                styles.deviceRow,
                connectedDevice?.id === d.id && styles.deviceRowActive,
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.deviceName}>{d.name || 'Unknown Device'}</Text>
                <Text style={styles.deviceId}>{d.id}</Text>
              </View>
              {d.rssi !== null && (
                <Text style={styles.rssi}>{d.rssi} dBm</Text>
              )}
            </Pressable>
          ))}
        </Card>

        <Card style={{ marginTop: spacing.md }} testID="offline-control-card">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Bluetooth size={20} color={colors.gold} />
            <Text style={styles.cardTitle}>Offline Control</Text>
          </View>
          <Text style={styles.helper}>
            {persistentBle
              ? 'Bluetooth se motor control active — internet na bhi ho, app chalegi.'
              : 'Internet na ho toh ESP32 se direct BLE connect karke offline control milta hai.'}
          </Text>
          {connectedDevice ? (
            persistentBle === connectedDevice.id ? (
              <Pressable
                testID="ble-disconnect-button"
                onPress={async () => {
                  setConnecting(true);
                  await bleDisconnect();
                  setConnecting(false);
                }}
                style={({ pressed }) => [
                  styles.outlineBtn,
                  pressed && { opacity: 0.85 },
                  connecting && { opacity: 0.6 },
                ]}
              >
                <Text style={styles.outlineBtnText}>Disconnect Bluetooth</Text>
              </Pressable>
            ) : (
              <Pressable
                testID="ble-connect-button"
                onPress={async () => {
                  setConnecting(true);
                  const ok = await connectAndKeep(connectedDevice.id);
                  setConnecting(false);
                  if (!ok) Alert.alert('Failed', 'BLE connect failed. Try again.');
                }}
                disabled={connecting}
                style={({ pressed }) => [
                  styles.primaryBtnAlt,
                  pressed && { opacity: 0.85 },
                  connecting && { opacity: 0.6 },
                ]}
              >
                <Bluetooth size={18} color={colors.bg} />
                <Text style={styles.primaryBtnAltText}>
                  {connecting ? 'Connecting…' : 'Connect for Offline Control'}
                </Text>
              </Pressable>
            )
          ) : (
            <Text style={[styles.helper, { color: colors.textDim }]}>
              Pehle upar se ek device pick karo.
            </Text>
          )}
        </Card>

        <Card style={{ marginTop: spacing.md }} testID="wifi-list-card">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Wifi size={20} color={colors.gold} />
            <Text style={styles.cardTitle}>Available WiFi</Text>
          </View>
          <Text style={styles.helper}>
            {!connectedDevice
              ? 'Pick a device above to scan WiFi.'
              : scanningWifi
              ? 'Scanning networks…'
              : networks.length === 0
              ? 'No networks found.'
              : `${networks.length} network(s)`}
          </Text>
          {networks.map((n) => (
            <Pressable
              key={n.ssid}
              testID={`wifi-network-${n.ssid}`}
              onPress={() => setSsid(n.ssid)}
              style={[
                styles.deviceRow,
                ssid === n.ssid && styles.deviceRowActive,
              ]}
            >
              <Text style={styles.deviceName}>{n.ssid}</Text>
              <Text style={styles.rssi}>{n.rssi} dBm</Text>
            </Pressable>
          ))}
        </Card>

        <Card style={{ marginTop: spacing.md }} testID="wifi-form-card">
          <Text style={styles.cardTitle}>Set Credentials</Text>
          <Text style={styles.inputLabel}>SSID</Text>
          <TextInput
            testID="wifi-ssid-input"
            value={ssid}
            onChangeText={setSsid}
            placeholder="MyHomeNetwork"
            placeholderTextColor={colors.textDim}
            style={styles.input}
            autoCapitalize="none"
          />
          <Text style={styles.inputLabel}>Password</Text>
          <View style={styles.pwWrap}>
            <Lock size={16} color={colors.textMuted} />
            <TextInput
              testID="wifi-password-input"
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor={colors.textDim}
              secureTextEntry
              style={[styles.input, { flex: 1, borderWidth: 0, paddingHorizontal: 8 }]}
              autoCapitalize="none"
            />
          </View>
          <Pressable
            testID="wifi-submit-button"
            onPress={onSubmit}
            style={({ pressed }) => [
              styles.primaryBtn,
              pressed && { opacity: 0.85 },
            ]}
          >
            <Send size={18} color={colors.bg} />
            <Text style={styles.primaryBtnText}>Send to Device</Text>
          </Pressable>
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
  header: { marginBottom: spacing.md },
  label: { ...fonts.label, color: colors.gold },
  title: { ...fonts.h1, color: colors.textMain, marginTop: 4 },
  subtitle: { ...fonts.body, color: colors.textMuted, marginTop: 6 },
  savedText: { ...fonts.small, color: colors.textMuted, marginTop: 8 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitle: { ...fonts.h3, color: colors.textMain },
  helper: { ...fonts.small, color: colors.textMuted, marginTop: 8, marginBottom: 8 },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1A1A1A',
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#101010',
    borderWidth: 1,
    borderColor: 'rgba(212,175,55,0.08)',
    marginTop: 8,
  },
  deviceRowActive: {
    borderColor: colors.gold,
  },
  deviceName: { ...fonts.bodyMed, color: colors.textMain },
  deviceId: { ...fonts.small, color: colors.textMuted, marginTop: 2 },
  rssi: { ...fonts.small, color: colors.gold, marginLeft: 8 },
  inputLabel: {
    ...fonts.label,
    color: colors.textMuted,
    marginTop: spacing.md,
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
    fontSize: 16,
  },
  pwWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#101010',
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  primaryBtn: {
    marginTop: spacing.lg,
    backgroundColor: colors.gold,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtnText: {
    ...fonts.bodyBold,
    color: colors.bg,
    letterSpacing: 0.5,
  },
  primaryBtnAlt: {
    marginTop: spacing.md,
    backgroundColor: colors.gold,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtnAltText: {
    ...fonts.bodyBold,
    color: colors.bg,
  },
  outlineBtn: {
    marginTop: spacing.md,
    borderWidth: 1.5,
    borderColor: colors.gold,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  outlineBtnText: {
    ...fonts.bodyBold,
    color: colors.gold,
  },
});
