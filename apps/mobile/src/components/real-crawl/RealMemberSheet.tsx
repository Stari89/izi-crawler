import { type Href, Redirect, router, useGlobalSearchParams, useIsFocused } from 'expo-router';
import { ShieldCheck, UserMinus } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { NEEDS_CONNECTION, NO_SERVER } from '@/components/join-lines';
import { Sheet } from '@/components/Sheet';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Pill } from '@/components/ui/pill';
import { SheetRow } from '@/components/ui/sheet-row';
import { Text } from '@/components/ui/text';
import {
  makeAdmin,
  type MakeAdminOutcome,
  removeMember,
  type RemoveMemberOutcome,
} from '@/data/admins';
import { useAppData } from '@/data/app/AppDataProvider';
import { isIn, useCrawl } from '@/data/crawls';
import { useMe } from '@/data/me';
import { useOffline } from '@/data/online';
import { useLivePull } from '@/data/sync/use-live-pull';
import { goBack } from '@/navigation/go-back';
import { isWeb } from '@/theme/platform';
import { fonts } from '@/theme/tokens';

import { useCrawlHref, useEndedExit } from './use-ended-exit';

// What stands for a member whose name the device does not have.
const NO_NAME = 'Someone';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// The question that is open, if one is.
type Asking = null | 'make-admin' | 'remove';

// What the sheet says after an answer. `isLast`: nothing more can be done from here (it is done,
// or it can no longer be done), so the sheet offers only to close.
type Said = { line: string; isLast: boolean };

const again = (line: string): Said => ({ line, isLast: false });
const last = (line: string): Said => ({ line, isLast: true });

// No answer came, and the call is not made again by itself: it may have got through.
const unreached = (what: string) =>
  again(
    `Could not reach the server. If it got through all the same, ${what} when you are back online.`,
  );

// What the sheet says after "Remove from the crawl". Null: it is done and shows; the sheet closes.
function removeLine(outcome: RemoveMemberOutcome, name: string): Said | null {
  switch (outcome) {
    case 'removed':
      return null;
    case 'removed-unseen':
      return last(`${name} was removed. It shows here after the next sync.`);
    case 'is-admin':
      return last(`${name} is an admin now, and an admin cannot be removed.`);
    case 'not-admin':
      return last('You are not an admin any more: only an admin can remove a member.');
    case 'ended':
      return last('The crawl has ended.');
    case 'not-found':
      return last('You are no longer in this crawl.');
    case 'try-again':
      return again('The crawl changed at the same moment. Try again.');
    case 'off':
      return again(NO_SERVER);
    case 'unreached':
      return unreached('the crew shows it');
    case 'failed':
      return again('The server could not remove them. Try again.');
  }
}

// What the sheet says after "Make admin". Null: it is done and shows; the sheet closes.
function makeAdminLine(outcome: MakeAdminOutcome, name: string): Said | null {
  switch (outcome) {
    case 'made':
      return null;
    case 'made-unseen':
      return last(`${name} is an admin now. It shows here after the next sync.`);
    case 'gone':
      return last(`${name} is no longer in the crawl.`);
    case 'not-admin':
      return last('You are not an admin any more: only an admin can make someone an admin.');
    case 'ended':
      return last('The crawl has ended.');
    case 'not-found':
      return last('You are no longer in this crawl.');
    case 'try-again':
      return again('The crawl changed at the same moment. Try again.');
    case 'off':
      return again(NO_SERVER);
    case 'unreached':
      return unreached('the crew shows it');
    case 'failed':
      return again('The server could not make them an admin. Try again.');
  }
}

// A member's sheet, of a crawl from the device's database, opened from the Crew tab. For an admin
// on a member who is no admin it has "Make admin" and "Remove from the crawl". Each asks first,
// in the sheet, and needs a connection; the device writes nothing itself: the server is asked,
// and the sync that follows brings the change to the Crew tab.
//
// Nothing else is offered here yet ("Show on the map" comes with the map), so the Crew tab opens
// the sheet only where it has something to offer. Opened by its address in any other case, or
// when that changes while it is open, it says what is true and offers only to close: the person
// is no admin, the member is an admin (nothing touches another admin), it is the person's own
// row, or the member is no longer in the crawl.
export function RealMemberSheet({ crawlId, personId }: { crawlId: string; personId: string }) {
  const appData = useAppData();
  const data = useCrawl(crawlId);
  const me = useMe();
  const offline = useOffline();
  const endedExit = useEndedExit(data === null ? null : data?.crawl);
  const pastHref = useCrawlHref(crawlId, 'past');
  const crewHref = useCrewHref(crawlId);
  // The sheet covers the Crew tab, whose own poll rests while it is not on top.
  useLivePull(data != null && isIn(data.crawl));
  const [asking, setAsking] = useState<Asking>(null);
  // The answer to the open question is on its way to the server.
  const [isSending, setIsSending] = useState(false);
  // The same, known at once: two presses can come before the render that turns the button off.
  const sending = useRef(false);
  const [said, setSaid] = useState<Said | null>(null);
  // It is done and the sheet is on its way out.
  const [isClosing, setIsClosing] = useState(false);
  // The member's name as the sheet last had it: someone who has gone is still named.
  const [known, setKnown] = useState<string | null>(null);

  // Whether the sheet is still what the person has open. They can put it away while an answer is
  // on its way (a swipe, the system's back, Escape), and the crawl can close under it: the answer
  // then finds nothing to close, and must not close the screen that is on top by then.
  const isFocused = useIsFocused();
  const isOpen = useRef(true);
  const stays = isFocused && endedExit === 'none';
  useEffect(() => {
    isOpen.current = stays;
    return () => {
      isOpen.current = false;
    };
  }, [stays]);

  const member = data?.members.find((one) => one.personId === personId);
  const memberName = member ? (member.name ?? NO_NAME) : null;
  if (memberName !== null && known !== memberName) setKnown(memberName);

  // Back to the Crew tab. In the browser a sheet loaded by its address has the crawl's first tab
  // beneath it, not Crew, so there it goes to Crew by name: one step back where Crew is beneath.
  const close = () => (isWeb ? router.dismissTo(crewHref) : goBack(crewHref));

  if (data === undefined || me === undefined || isClosing || endedExit === 'blank') {
    return <Sheet label="Member" onClose={close} />;
  }
  if (endedExit === 'past') return <Redirect href={pastHref} />;
  if (data === null || data.crawl.sendState === 'refused') {
    return (
      <Sheet label="Member" fallback="/crawls">
        <Text variant="muted">Crawl not found.</Text>
        <Button variant="outline" label="Close" onPress={() => goBack('/crawls')} />
      </Sheet>
    );
  }

  const name = memberName ?? known ?? 'This person';
  const isMe = me?.personId === personId;
  const iAmAdmin = data.members.some((one) => one.personId === me?.personId && one.isAdmin);

  const send = async (what: Exclude<Asking, null>) => {
    if (sending.current) return;
    sending.current = true;
    setIsSending(true);
    setSaid(null);
    try {
      const line =
        what === 'remove'
          ? removeLine(await removeMember(appData, crawlId, personId), name)
          : makeAdminLine(await makeAdmin(appData, crawlId, personId), name);
      if (!isOpen.current) {
        sending.current = false;
        return;
      }
      if (line === null) {
        // Done, and the Crew tab beneath shows it.
        setIsClosing(true);
        close();
      } else {
        setSaid(line);
      }
    } catch (error) {
      setSaid(
        again(`Could not ${what === 'remove' ? 'remove them' : 'do it'}: ${messageOf(error)}`),
      );
    }
    sending.current = false;
    setIsSending(false);
    setAsking(null);
  };

  // Why the sheet offers nothing, when it does not. While an answer is on its way the question
  // stays as it is: the sync that brings the change comes before the answer is told.
  const nothing: string | null = isSending
    ? null
    : said?.isLast
      ? said.line
      : !member
        ? known === null
          ? 'This person is not in the crawl.'
          : `${known} is no longer in the crawl.`
        : isMe
          ? 'This is you. What you can do yourself is in Crawl settings.'
          : !iAmAdmin
            ? 'Only an admin can make someone an admin or remove them.'
            : member.isAdmin
              ? `${name} is an admin. An admin cannot be removed, and only they can stop being one.`
              : null;

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 2 }}>
      <Avatar name={name} />
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        style={{ flexShrink: 1, minWidth: 0, fontFamily: fonts.bodySemibold, fontSize: 16 }}
      >
        {name}
      </Text>
      {member?.isAdmin && <Pill label="Admin" />}
    </View>
  );

  if (nothing !== null) {
    return (
      <Sheet label={name} onClose={close}>
        {header}
        <Text testID="member-sheet-said" variant="muted">
          {nothing}
        </Text>
        <Button variant="outline" label="Close" onPress={close} />
      </Sheet>
    );
  }

  if (asking !== null) {
    const isRemove = asking === 'remove';
    return (
      <Sheet label={name} onClose={close}>
        {header}
        <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
          {isRemove ? `Remove ${name} from the crawl?` : `Make ${name} an admin?`}
        </Text>
        <Text variant="muted">
          {isRemove
            ? 'The crawl goes from their device. They can ask to join again, and only an admin can let them back in.'
            : 'They can let people in, remove members, change the settings and end the crawl. You cannot take it back: only they can stop being an admin.'}
        </Text>
        {offline && (
          <Text variant="muted" style={{ fontSize: 12.5 }}>
            {NEEDS_CONNECTION}
          </Text>
        )}
        <Button
          variant="outline"
          label={
            isRemove
              ? isSending
                ? 'Removing...'
                : 'Remove from the crawl'
              : isSending
                ? 'Making admin...'
                : 'Make admin'
          }
          disabled={isSending || offline}
          onPress={() => void send(asking)}
        />
        <Button
          variant="ghost"
          label="Cancel"
          disabled={isSending}
          onPress={() => setAsking(null)}
        />
      </Sheet>
    );
  }

  const open = (next: Asking) => {
    setSaid(null);
    setAsking(next);
  };
  return (
    <Sheet label={name} onClose={close}>
      {header}
      <SheetRow
        icon={ShieldCheck}
        title="Make admin"
        subtitle={offline ? NEEDS_CONNECTION : 'They can do everything you can'}
        disabled={offline}
        onPress={() => open('make-admin')}
      />
      <SheetRow
        plain
        icon={UserMinus}
        title="Remove from the crawl"
        subtitle={offline ? NEEDS_CONNECTION : 'They can ask to join again'}
        disabled={offline}
        onPress={() => open('remove')}
      />
      {said !== null && (
        <Text testID="member-sheet-said" variant="muted">
          {said.line}
        </Text>
      )}
    </Sheet>
  );
}

// The Crew tab of the same crawl: where closing the sheet leads when nothing is beneath it (a
// page loaded directly in the browser). A fixture is chosen by the address alone, so the address
// has to name it again.
function useCrewHref(crawlId: string): Href {
  const { fixture } = useGlobalSearchParams<{ fixture?: string }>();
  const params = typeof fixture === 'string' ? { crawlId, fixture } : { crawlId };
  return { pathname: '/crawl/[crawlId]/crew', params };
}
