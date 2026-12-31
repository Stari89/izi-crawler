import { Link, router, Stack } from 'expo-router';
import { Clock, Code, Trash2, User } from 'lucide-react-native';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CardRows } from '@/components/CardRows';
import { NAME_RULE, NameField } from '@/components/NameField';
import { ActionRow } from '@/components/SettingsRows';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { GradientText } from '@/components/ui/gradient-text';
import { Sunset } from '@/components/ui/sunset';
import { Text } from '@/components/ui/text';
import { useAppData, useAppDataState } from '@/data/app/AppDataProvider';
import { useDatabase } from '@/data/DatabaseProvider';
import { isValidName, type Me, setName, useMe } from '@/data/me';
import { useOffline } from '@/data/online';
import { discard } from '@/data/outbox/outbox';
import { colors, fonts } from '@/theme/tokens';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// A name typed into the field and not saved, and whose it is.
type UnsavedName = { personId: string; name: string };

// The name, saved when the field is left or submitted. It needs no connection.
function NameSection({ me, unsavedRef }: { me: Me; unsavedRef: RefObject<UnsavedName | null> }) {
  const database = useDatabase();
  // Null while the field shows the stored name.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stored = me.name ?? '';
  const isBad = draft !== null && draft.trim() !== stored && !isValidName(draft);

  // The name on its way into the database. "Done" on the keyboard submits and then blurs: the
  // second of the two must not save the same name again.
  const saving = useRef<string | null>(null);

  const save = async () => {
    if (draft === null) return;
    const name = draft.trim();
    if (name === stored) {
      setDraft(null);
      return;
    }
    // What cannot be a name stays in the field, with the rule under it; the stored name stays.
    if (!isValidName(draft) || saving.current === name) return;
    saving.current = name;
    setError(null);
    try {
      await setName(database, name);
      // Text typed while it was saved stays in the field.
      setDraft((now) => (now !== null && now.trim() === name ? null : now));
    } catch (e) {
      setError(`Could not save the name: ${messageOf(e)}`);
    } finally {
      saving.current = null;
    }
  };

  // What the screen saves if it goes while the field still holds an unsavedRef name (below).
  useEffect(() => {
    const changed = draft !== null && draft.trim() !== stored && isValidName(draft);
    unsavedRef.current =
      changed && saving.current !== draft.trim()
        ? { personId: me.personId, name: draft.trim() }
        : null;
  });

  const discardName = async () => {
    if (me.nameActionId === null) return;
    setError(null);
    try {
      await discard(database, me.nameActionId);
    } catch (e) {
      setError(messageOf(e));
    }
  };

  return (
    <>
      <NameField
        value={draft ?? stored}
        onChangeText={setDraft}
        onBlur={() => void save()}
        onSubmitEditing={() => void save()}
      />
      <Text variant="muted" style={{ fontSize: 12.5 }}>
        {isBad ? NAME_RULE : 'The name your crew sees.'}
      </Text>
      {me.sendState === 'waiting' && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Clock size={13} color={colors.mutedForeground} />
          <Text variant="muted" style={{ fontSize: 12.5 }}>
            Waiting to send
          </Text>
        </View>
      )}
      {me.sendState === 'refused' && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text variant="muted" style={{ flex: 1, minWidth: 0, fontSize: 12.5 }}>
            {`Not sent: ${me.refusalReason ?? 'the server did not take it'}`}
          </Text>
          <Button variant="outline" size="sm" label="Discard" onPress={() => void discardName()} />
        </View>
      )}
      {error !== null && <Text variant="muted">{error}</Text>}
    </>
  );
}

type Deleting =
  | { step: 'idle' }
  | { step: 'asking' }
  | { step: 'deleting' }
  // What to say after a deletion that did not go through.
  | { step: 'idle'; said: string };

function DeleteSection({ me }: { me: Me }) {
  const appData = useAppData();
  const data = useAppDataState();
  const offline = useOffline();
  const [deleting, setDeleting] = useState<Deleting>({ step: 'idle' });
  const isOpen = data.kind === 'open';
  const keyMissing = isOpen && data.keyMissing;
  const deletePending = isOpen && data.deletePending;
  // Only a device the server knows has something to delete there. A fixture has no server.
  const asksServer = me.registered && !keyMissing && isOpen && data.fixture === null;
  const needsConnection = asksServer && offline;

  const onDelete = async () => {
    setDeleting({ step: 'deleting' });
    try {
      const outcome = await appData.deleteMyData();
      if (outcome === 'not-deleted') {
        setDeleting({ step: 'idle', said: 'Could not reach the server. Nothing was deleted.' });
      } else {
        // 'pending' is said by the line below, for as long as it lasts.
        setDeleting({ step: 'idle' });
      }
    } catch (e) {
      setDeleting({ step: 'idle', said: `Could not delete: ${messageOf(e)}` });
    }
  };

  return (
    <>
      {keyMissing && (
        <Text variant="muted" style={{ fontSize: 12.5 }}>
          {'This device lost its key and cannot sync any more. "Delete my data" starts it afresh.'}
        </Text>
      )}
      {deletePending && deleting.step !== 'deleting' && (
        <Text variant="muted" style={{ fontSize: 12.5 }}>
          Deleting your data did not finish. It needs a connection, and is tried again when the app
          opens.
        </Text>
      )}
      {deleting.step === 'idle' ? (
        <CardRows>
          <ActionRow
            plain
            title="Delete my data"
            icon={<Trash2 size={18} color={colors.mutedForeground} />}
            disabled={needsConnection}
            note={needsConnection ? 'Needs a connection' : undefined}
            onPress={() => setDeleting({ step: 'asking' })}
          />
        </CardRows>
      ) : (
        <Card>
          <View style={{ gap: 12 }}>
            <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
              Delete your data?
            </Text>
            <Text variant="muted">
              {keyMissing
                ? 'Your name and your crawls are removed from this device. What the server holds stays there: this device can no longer reach it.'
                : 'Your name and your crawls are removed from this device and from the server. This cannot be undone.'}
            </Text>
            <Button
              variant="outline"
              label={deleting.step === 'deleting' ? 'Deleting...' : 'Delete'}
              disabled={deleting.step === 'deleting' || needsConnection}
              onPress={() => void onDelete()}
            />
            <Button
              variant="ghost"
              label="Cancel"
              disabled={deleting.step === 'deleting'}
              onPress={() => setDeleting({ step: 'idle' })}
            />
          </View>
        </Card>
      )}
      {'said' in deleting && <Text variant="muted">{deleting.said}</Text>}
    </>
  );
}

// One screen for everyone: nobody is signed in until accounts are built (feature 11).
export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const me = useMe();
  const database = useDatabase();
  const name = me?.name ?? null;

  // Leaving the screen with the keyboard still up does not blur the field on the phones: a name
  // that was typed is saved then too. Only when the screen itself goes, and only for the person
  // it was typed for: after "Delete my data", or with another database beneath the screen, the
  // name belongs to nobody.
  const unsavedRef = useRef<UnsavedName | null>(null);
  const personId = useRef<string | null>(null);
  useEffect(() => {
    personId.current = me?.personId ?? null;
  });
  useEffect(
    () => () => {
      const left = unsavedRef.current;
      if (left === null || left.personId !== personId.current) return;
      void setName(database, left.name).catch(() => undefined);
    },
    [database],
  );

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={{ padding: 18, paddingBottom: 18 + insets.bottom, gap: 10 }}
    >
      <Stack.Screen options={{ title: 'Profile' }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 6 }}>
        <Sunset style={{ width: 68, height: 68, borderRadius: 34, padding: 2 }}>
          <View
            style={{
              flex: 1,
              borderRadius: 32,
              backgroundColor: colors.cardRaised,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {name === null ? (
              <View testID="profile-avatar-icon">
                <User size={28} color={colors.mutedForeground} />
              </View>
            ) : (
              <Text
                testID="profile-avatar-initial"
                style={{ fontFamily: fonts.display, fontSize: 24 }}
              >
                {name.charAt(0).toUpperCase()}
              </Text>
            )}
          </View>
        </Sunset>
        <View style={{ flex: 1, minWidth: 0 }}>
          {name === null ? (
            <Text variant="muted" numberOfLines={1} style={{ fontSize: 15 }}>
              No name yet
            </Text>
          ) : (
            <Text
              testID="profile-name"
              numberOfLines={1}
              style={{ fontFamily: fonts.display, fontSize: 20 }}
            >
              {name}
            </Text>
          )}
        </View>
      </View>
      {/* Keyed by the person: after "Delete my data" the field starts again. */}
      {me && <NameSection unsavedRef={unsavedRef} key={`name-${me.personId}`} me={me} />}
      <Card>
        <View style={{ gap: 10 }}>
          <Text style={{ fontFamily: fonts.display, fontSize: 16 }}>Keep your crawls</Text>
          <Text variant="muted">
            Sign in to keep your crawls and routes if you lose this phone, and to use them on your
            other devices.
          </Text>
          <Button label="Sign in" variant="outline" onPress={() => router.push('/sign-in')} />
          <Button
            label="Create an account"
            variant="ghost"
            onPress={() => router.push({ pathname: '/sign-in', params: { mode: 'create' } })}
          />
        </View>
      </Card>
      {me && <DeleteSection key={`delete-${me.personId}`} me={me} />}
      <Text variant="muted" style={{ fontSize: 12, textAlign: 'center', marginTop: 8 }}>
        Map and venue data © OpenStreetMap contributors
      </Text>
      <Link href="/dev" asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Dev"
          style={{
            alignSelf: 'center',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingVertical: 12,
          }}
        >
          <GradientIcon icon={Code} size={16} />
          <GradientText accessible={false} style={{ fontFamily: fonts.body, fontSize: 13.5 }}>
            Dev
          </GradientText>
        </Pressable>
      </Link>
    </ScrollView>
  );
}
