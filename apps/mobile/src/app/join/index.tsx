import { parseInviteCode, tidyInviteCode } from '@izi-crawler/shared';
import { router, Stack } from 'expo-router';
import { useState } from 'react';

import { FormScreen } from '@/components/FormScreen';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { useMe } from '@/data/me';
import { noteInvitePress } from '@/navigation/invite-press';

const CODE_RULE = 'A code has 6 letters and digits, without 0, 1, I and O.';

// "Join a crawl": the short code of an invite, typed or pasted (a pasted join link gives its
// code). An invite link skips this screen. Scanning the QR code comes with its own slice.
export default function JoinScreen() {
  const me = useMe();
  const [text, setText] = useState('');
  const code = parseInviteCode(text);
  // Said once there is enough typed to know that it cannot be a code.
  const isWrong = code === null && text.length >= 6;
  // Until the identity is read, nothing says whose press this is.
  const canJoin = code !== null && me != null;

  const onJoin = () => {
    if (code === null || me == null) return;
    // "Join" is the person asking about this code: the join page looks it up at once.
    noteInvitePress(me.personId, code);
    router.push({ pathname: '/join/[code]', params: { code } });
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Join a crawl' }} />
      <FormScreen>
        <Text variant="muted">Type the code from the invite.</Text>
        <TextField
          variant="code"
          value={text}
          onChangeText={(typed) => setText(parseInviteCode(typed) ?? tidyInviteCode(typed))}
          accessibilityLabel="Join code"
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="go"
          onSubmitEditing={onJoin}
        />
        {isWrong && (
          <Text variant="muted" style={{ fontSize: 12.5 }}>
            {CODE_RULE}
          </Text>
        )}
        <Button label="Join" disabled={!canJoin} onPress={onJoin} />
      </FormScreen>
    </>
  );
}
