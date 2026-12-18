import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Button, Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { resetToHome } from '@/navigation/go-home';

export default function SignInScreen() {
  // "Create an account" on Welcome opens this screen with mode=create.
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const [creating, setCreating] = useState(mode === 'create');
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: creating ? 'Create an account' : 'Sign in' }} />
      <Button title="Continue with Google" onPress={resetToHome} />
      <Button title="Continue with Apple" onPress={resetToHome} />
      <Text>or</Text>
      {creating && <TextInput placeholder="Name" style={styles.field} />}
      <TextInput placeholder="Email" autoCapitalize="none" style={styles.field} />
      <TextInput placeholder="Password" secureTextEntry style={styles.field} />
      <Button title={creating ? 'Create account' : 'Sign in'} onPress={resetToHome} />
      {!creating && <Text>Forgot password?</Text>}
      <Pressable onPress={() => setCreating(!creating)}>
        <Text>{creating ? 'I already have one' : 'Create an account'}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
  field: { borderWidth: 1, padding: 8 },
});
