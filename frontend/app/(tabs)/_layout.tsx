import React from 'react';
import { Tabs } from 'expo-router';
import { Home, Clock, Wifi, Settings as SettingsIcon } from 'lucide-react-native';
import { Platform, View, StyleSheet } from 'react-native';
import { colors } from '../../src/theme';

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.gold,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarLabelStyle: {
          fontFamily: 'Manrope_600SemiBold',
          fontSize: 11,
          letterSpacing: 1,
          textTransform: 'uppercase',
        },
        tabBarStyle: {
          backgroundColor: colors.bg,
          borderTopWidth: 1,
          borderTopColor: colors.borderSubtle,
          height: Platform.OS === 'ios' ? 88 : 68,
          paddingTop: 8,
          paddingBottom: Platform.OS === 'ios' ? 28 : 10,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}>
              <Home size={22} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: 'Schedule',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}>
              <Clock size={22} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="network"
        options={{
          title: 'Network',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}>
              <Wifi size={22} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}>
              <SettingsIcon size={22} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIcon>
          ),
        }}
      />
    </Tabs>
  );
}

function TabIcon({ focused, children }: { focused: boolean; children: React.ReactNode }) {
  return (
    <View style={[styles.iconBox, focused && styles.iconBoxActive]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  iconBox: {
    padding: 8,
    borderRadius: 12,
  },
  iconBoxActive: {
    backgroundColor: 'rgba(212,175,55,0.12)',
  },
});
