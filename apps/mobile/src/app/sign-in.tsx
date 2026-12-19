import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Divider } from '@/components/ui/divider';
import { LinkLine } from '@/components/ui/link-line';
import { TextField } from '@/components/ui/text-field';
import { resetToHome } from '@/navigation/go-home';
import { colors } from '@/theme/tokens';

export default function SignInScreen() {
  // "Create an account" on Welcome opens this screen with mode=create.
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const [creating, setCreating] = useState(mode === 'create');
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Stack.Screen options={{ title: creating ? 'Create an account' : 'Sign in' }} />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: 18,
          paddingTop: 12,
          paddingBottom: 22 + insets.bottom,
          gap: 12,
        }}
      >
        <Button label="Continue with Google" variant="outline" onPress={resetToHome} />
        <Button label="Continue with Apple" variant="outline" onPress={resetToHome} />
        <Divider label="or" />
        {creating && <TextField placeholder="Name" />}
        <TextField placeholder="Email" autoCapitalize="none" keyboardType="email-address" />
        <TextField placeholder="Password" secureTextEntry />
        <Button label={creating ? 'Create account' : 'Sign in'} onPress={resetToHome} />
        {!creating && <LinkLine muted label="Forgot password?" onPress={() => {}} />}
        <View style={{ flex: 1 }} />
        {creating ? (
          <LinkLine
            prefix="Have an account?"
            label="Sign in"
            onPress={() => setCreating(false)}
          />
        ) : (
          <LinkLine
            prefix="New here?"
            label="Create an account"
            onPress={() => setCreating(true)}
          />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
