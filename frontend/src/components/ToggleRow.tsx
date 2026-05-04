import React from 'react';
import { View, Text, Switch, StyleSheet } from 'react-native';
import { colors, fonts } from '../theme';

type Props = {
  title: string;
  description?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  testID?: string;
};

export default function ToggleRow({
  title,
  description,
  value,
  onChange,
  testID,
}: Props) {
  return (
    <View style={styles.row}>
      <View style={styles.textCol}>
        <Text style={styles.title}>{title}</Text>
        {description ? (
          <Text style={styles.desc}>{description}</Text>
        ) : null}
      </View>
      <Switch
        testID={testID}
        value={!!value}
        onValueChange={onChange}
        trackColor={{ false: '#2a2a2a', true: colors.gold }}
        thumbColor={value ? '#fff' : '#666'}
        ios_backgroundColor="#2a2a2a"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  textCol: { flex: 1, paddingRight: 16 },
  title: { ...fonts.bodyMed, color: colors.textMain },
  desc: {
    ...fonts.small,
    color: colors.textMuted,
    marginTop: 2,
  },
});
