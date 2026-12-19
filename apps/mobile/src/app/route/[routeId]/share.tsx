import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { NotFound } from '@/components/NotFound';
import { findRoute, type SavedRoute } from '@/sample';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

const choices: { value: SavedRoute['visibility']; label: string }[] = [
  { value: 'only-me', label: 'Only me' },
  { value: 'link', label: 'People with the link' },
  { value: 'public', label: 'Everyone (public)' },
];

export default function ShareRouteScreen() {
  const { routeId } = useLocalSearchParams<{ routeId: string }>();
  const route = findRoute(routeId);
  const [visibility, setVisibility] = useState(route?.visibility ?? 'only-me');
  const [editable, setEditable] = useState(route?.linkEditable ?? false);
  if (!route) return <NotFound what="Route" />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Share a route' }} />
      <Text style={styles.label}>Who can see it</Text>
      {choices.map((choice) => (
        <Pressable
          key={choice.value}
          accessibilityRole="radio"
          accessibilityState={{ selected: visibility === choice.value }}
          onPress={() => setVisibility(choice.value)}
          style={[styles.row, visibility === choice.value && styles.selected]}
        >
          <Text>{choice.label}</Text>
          {visibility === choice.value && <Text>✓</Text>}
        </Pressable>
      ))}
      <Text style={styles.label}>With the link</Text>
      <View style={styles.switchRow}>
        <Text style={styles.flex}>People with the link can edit the stops</Text>
        <Switch
          accessibilityLabel="People with the link can edit the stops"
          value={editable}
          onValueChange={setEditable}
        />
      </View>
      <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
        <Text>Share link</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  label: { fontFamily: fonts.bodySemibold },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
  },
  selected: { borderWidth: 3, borderColor: colors.orange },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  flex: { flex: 1 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
});
