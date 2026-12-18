import { Link, Stack } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { screenList } from '@/dev/screen-list';

const groups = [...new Set(screenList.map((s) => s.group))];

export default function AllScreensScreen() {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'All screens' }} />
      {groups.map((group) => (
        <View key={group} style={styles.section}>
          <Text style={styles.group}>{group}</Text>
          {screenList
            .filter((s) => s.group === group)
            .map((s) => (
              <Link key={s.path} href={s.href}>
                {s.title}
              </Link>
            ))}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 8 },
  section: { gap: 8 },
  group: { fontSize: 18, fontWeight: '600', marginTop: 12 },
});
