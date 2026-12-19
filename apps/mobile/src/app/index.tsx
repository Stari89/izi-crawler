import { Link, router } from 'expo-router';
import { Button, ScrollView, StyleSheet } from 'react-native';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

export default function WelcomeScreen() {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Izi Crawler</Text>
      <Button title="Join a crawl" onPress={() => router.push('/join')} />
      <Button title="Sign in" onPress={() => router.push('/sign-in')} />
      <Button
        title="Create an account"
        onPress={() => router.push({ pathname: '/sign-in', params: { mode: 'create' } })}
      />
      <Link href="/dev" style={{ color: colors.orange }}>
        Dev
      </Link>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
  title: { fontSize: 22, fontFamily: fonts.bodySemibold },
});
