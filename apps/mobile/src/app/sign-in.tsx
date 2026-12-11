import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

// Signing in ends the entry flow: clear the stack, then land on Crawls.
function enterHome() {
  if (router.canDismiss()) router.dismissAll();
  router.replace('/crawls');
}

export default function SignInScreen() {
  const [creating, setCreating] = useState(false);
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Button title="Continue with Google" onPress={enterHome} />
      <Button title="Continue with Apple" onPress={enterHome} />
      <Text>or</Text>
      {creating && <TextInput placeholder="Name" style={styles.field} />}
      <TextInput placeholder="Email" autoCapitalize="none" style={styles.field} />
      <TextInput placeholder="Password" secureTextEntry style={styles.field} />
      <Button title={creating ? 'Create account' : 'Sign in'} onPress={enterHome} />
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
