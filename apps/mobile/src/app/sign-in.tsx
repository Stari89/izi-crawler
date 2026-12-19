import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { Button } from '@/components/ui/button';
import { Divider } from '@/components/ui/divider';
import { LinkLine } from '@/components/ui/link-line';
import { TextField } from '@/components/ui/text-field';
import { resetToHome } from '@/navigation/go-home';

export default function SignInScreen() {
  // "Create an account" on Welcome opens this screen with mode=create.
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const [creating, setCreating] = useState(mode === 'create');
  return (
    <>
      <Stack.Screen options={{ title: creating ? 'Create an account' : 'Sign in' }} />
      <FormScreen pinBottom>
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
          <LinkLine prefix="Have an account?" label="Sign in" onPress={() => setCreating(false)} />
        ) : (
          <LinkLine
            prefix="New here?"
            label="Create an account"
            onPress={() => setCreating(true)}
          />
        )}
      </FormScreen>
    </>
  );
}
