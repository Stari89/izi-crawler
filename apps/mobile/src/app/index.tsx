import { Link, router } from 'expo-router';
import { Button, ScrollView, StyleSheet, Text } from 'react-native';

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
      <Link href="/dev">Dev</Link>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
  title: { fontSize: 22, fontWeight: '600' },
});
