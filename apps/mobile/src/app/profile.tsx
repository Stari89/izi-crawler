import { Link } from 'expo-router';
import { Button, ScrollView, StyleSheet, Text } from 'react-native';

import { me } from '@/sample';

export default function ProfileScreen() {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text>Name</Text>
      <Text style={styles.title}>{me.name}</Text>
      <Text>{me.email}</Text>
      <Text style={styles.group}>Sign-in methods</Text>
      <Text>Email</Text>
      <Text>Google</Text>
      <Text>Apple</Text>
      <Button title="Sign out" onPress={() => {}} />
      <Button title="Delete account" onPress={() => {}} />
      <Link href="/dev">Dev</Link>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
  title: { fontSize: 22, fontWeight: '600' },
  group: { fontSize: 18, fontWeight: '600', marginTop: 12 },
});
