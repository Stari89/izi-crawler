import { Link, Stack } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { screenList } from '@/dev/screen-list';
import { GradientText } from '@/components/ui/gradient-text';
import { Text } from '@/components/ui/text';
import { fonts } from '@/theme/tokens';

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
              <Link key={`${s.path}#${s.variant ?? ''}`} href={s.href} asChild>
                <Pressable accessibilityRole="link" accessibilityLabel={s.title}>
                  <GradientText style={{ fontFamily: fonts.body, fontSize: 16 }}>
                    {s.title}
                  </GradientText>
                </Pressable>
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
  group: { fontSize: 18, fontFamily: fonts.bodySemibold, marginTop: 12 },
});
