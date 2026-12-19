import { Link, Stack } from 'expo-router';
import { Button, Pressable, ScrollView, StyleSheet } from 'react-native';

import { resetToWelcome } from '@/navigation/go-home';
import { me } from '@/sample';
import { GradientText } from '@/components/ui/gradient-text';
import { Text } from '@/components/ui/text';
import { fonts } from '@/theme/tokens';

export default function ProfileScreen() {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Profile' }} />
      <Text>Name</Text>
      <Text style={styles.title}>{me.name}</Text>
      <Text>{me.email}</Text>
      <Text style={styles.group}>Sign-in methods</Text>
      <Text>Email</Text>
      <Text>Google</Text>
      <Text>Apple</Text>
      <Button title="Sign out" onPress={resetToWelcome} />
      <Button title="Delete account" onPress={() => {}} />
      <Link href="/dev" asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Dev"
          style={{ alignSelf: 'flex-start' }}
        >
          <GradientText style={{ fontFamily: fonts.body, fontSize: 16 }}>Dev</GradientText>
        </Pressable>
      </Link>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
  title: { fontSize: 22, fontFamily: fonts.bodySemibold },
  group: { fontSize: 18, fontFamily: fonts.bodySemibold, marginTop: 12 },
});
