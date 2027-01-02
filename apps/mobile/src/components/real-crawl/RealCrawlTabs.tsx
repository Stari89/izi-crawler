import { router, useGlobalSearchParams, useIsFocused } from 'expo-router';
import { ChevronRight, Settings } from 'lucide-react-native';
import { useState, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { CrewStrip } from '@/components/CrewStrip';
import { NEEDS_CONNECTION, NO_SERVER, UNREACHED } from '@/components/join-lines';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { GradientText } from '@/components/ui/gradient-text';
import { Pill } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { useAppData } from '@/data/app/AppDataProvider';
import {
  answerJoinRequest,
  type AnswerJoinRequestOutcome,
  type CrawlJoinRequest,
} from '@/data/crawl-join-requests';
import { useMe } from '@/data/me';
import { useOffline } from '@/data/online';
import { webKeyActivation } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

import { useCrewLine } from './crew-line';
import {
  type RealCrawl,
  useRealCrawl,
  useRequestsOfRealCrawl,
  useStopsOfRealCrawl,
} from './real-crawl-context';
import { useCrawlHref } from './use-ended-exit';

// The four tabs of a crawl from the device's database. Each shows only what is true of the
// crawl today; the parts whose feature is not built are left out, not filled with samples.

// What stands for a member whose name the device does not have.
const NO_NAME = 'Someone';
// A member's status line: they have checked in at the stop the crew is at.
const WITH_THE_CREW = 'With the crew';

// Where the crew is and for how long; with no connection, how old that is. A tap opens the
// Stops tab. Nothing before the first stop: there is nothing to say of the crew. No next stop
// and no distance until routes and the map are built.
function RealCrewStrip() {
  const { crawl } = useRealCrawl();
  const crew = useCrewLine(useStopsOfRealCrawl());
  const stopsHref = useCrawlHref(crawl.id, 'stops');
  if (crew == null) return null;
  return (
    <View testID="crew-strip">
      <CrewStrip line={crew.line} detail={crew.detail} onPress={() => router.navigate(stopsHref)} />
    </View>
  );
}

export function RealMapTab() {
  return (
    <View style={styles.fill}>
      <MapPlaceholder fill label="Map: members who share location, the route, the stops" />
      <View style={styles.overMap}>
        <RealCrewStrip />
      </View>
    </View>
  );
}

// Who started the crawl is in its details. A crawl that has none yet (its start has not come
// back from the server) has one member, who started it. With the details, no name means the
// person who started it is gone or never gave one.
function startLine(details: RealCrawl['details'], members: RealCrawl['members']): string {
  if (details !== null) {
    return details.startedByName === null
      ? 'The crawl started'
      : `${details.startedByName} started the crawl`;
  }
  const starter = members[0];
  return starter ? `${starter.name ?? NO_NAME} started the crawl` : 'The crawl started';
}

export function RealChatTab() {
  const { members, details } = useRealCrawl();
  return (
    <View style={styles.fill}>
      <View style={styles.overChat}>
        <RealCrewStrip />
      </View>
      <ScrollView style={styles.fill} contentContainerStyle={styles.lines}>
        <View style={styles.log}>
          <Text style={styles.logText}>{startLine(details, members)}</Text>
        </View>
      </ScrollView>
    </View>
  );
}

type Answer = 'let-in' | 'decline';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// What the tab says after "Let in" or "Decline". Null when there is nothing to say: the row
// goes, and whoever was let in is among the members.
function answerLine(
  outcome: AnswerJoinRequestOutcome,
  answer: Answer,
  name: string,
): string | null {
  switch (outcome) {
    case 'done':
      return null;
    case 'done-unseen':
      return answer === 'let-in'
        ? `${name} is in. It shows here after the next sync.`
        : 'Declined. It shows here after the next sync.';
    case 'gone':
      // The server does not say which of the two it was.
      return `${name} is no longer waiting: they were answered already, or they cancelled.`;
    case 'ended':
      return 'The crawl has ended.';
    case 'not-allowed':
      return 'Only an admin can answer in this crawl.';
    case 'not-found':
      return 'The server no longer has this crawl.';
    case 'try-again':
      return 'The crawl changed at the same moment. Try again.';
    case 'off':
      return NO_SERVER;
    case 'unreached':
      return UNREACHED;
    case 'failed':
      return answer === 'let-in' ? 'Could not let them in. Try again.' : 'Could not decline.';
  }
}

// What was said last. `until` names the request a line about the next sync, or about a call
// that got no answer, is about: the line is over once that request has left the device (the
// answer may have arrived though its reply did not).
type Said = { line: string; until?: string };

// "Wants to join": the requests this person may answer, each with "Let in" and "Decline". Both
// need a connection, and the device writes nothing itself: the server is asked, and the sync
// that follows takes the row away and brings the new member. Shown only while there is a
// request, or something to say about the last answer.
function WantsToJoin({ crawlId }: { crawlId: string }) {
  const appData = useAppData();
  const { waiting: shown, isOnDevice, markAnswered } = useRequestsOfRealCrawl();
  const offline = useOffline();
  const isFocused = useIsFocused();
  // The requests an answer is on its way for.
  const [busy, setBusy] = useState<readonly string[]>([]);
  // The same, known at once: two presses can come before the render that turns the row off.
  const sending = useRef(new Set<string>());
  const [said, setSaid] = useState<Said | null>(null);
  // A line is about what was just done: it does not wait for the person on another tab.
  if (!isFocused && said !== null) setSaid(null);

  const line =
    said === null || (said.until !== undefined && !isOnDevice(said.until)) ? null : said.line;
  if (shown.length === 0 && line === null) return null;

  const onAnswer = async (request: CrawlJoinRequest, answer: Answer) => {
    if (sending.current.has(request.id)) return;
    sending.current.add(request.id);
    setBusy((now) => [...now, request.id]);
    setSaid(null);
    try {
      const outcome = await answerJoinRequest(appData, crawlId, request.id, answer);
      if (outcome === 'done' || outcome === 'done-unseen' || outcome === 'gone') {
        markAnswered(request.id);
      }
      const text = answerLine(outcome, answer, request.name);
      if (text !== null) {
        setSaid({
          line: text,
          until: outcome === 'done-unseen' || outcome === 'unreached' ? request.id : undefined,
        });
      }
    } catch (error) {
      setSaid({ line: `Could not answer: ${messageOf(error)}` });
    }
    sending.current.delete(request.id);
    setBusy((now) => now.filter((id) => id !== request.id));
  };

  return (
    <View testID="wants-to-join" style={styles.requests}>
      <Text variant="label">
        {shown.length > 0 ? `Wants to join · ${shown.length}` : 'Wants to join'}
      </Text>
      {shown.length > 0 && (
        <Card className="py-1">
          {shown.map((request, index) => {
            const isOff = offline || busy.includes(request.id);
            return (
              <View key={request.id}>
                {index > 0 && <View style={styles.separator} />}
                <View style={styles.requestRow}>
                  <View style={styles.requestTop}>
                    <Avatar name={request.name} />
                    <Text numberOfLines={1} style={[styles.name, styles.requestName]}>
                      {request.name}
                    </Text>
                    <Button
                      variant="outline"
                      size="sm"
                      label="Decline"
                      accessibilityLabel={`Decline ${request.name}`}
                      disabled={isOff}
                      onPress={() => void onAnswer(request, 'decline')}
                    />
                    <Button
                      size="sm"
                      label="Let in"
                      accessibilityLabel={`Let ${request.name} in`}
                      disabled={isOff}
                      onPress={() => void onAnswer(request, 'let-in')}
                    />
                  </View>
                  {/* Under the row, so a narrow phone does not cut it short. */}
                  {request.removedEarlier && <Text style={styles.removed}>Removed earlier</Text>}
                </View>
              </View>
            );
          })}
        </Card>
      )}
      {offline && shown.length > 0 && (
        <Text testID="requests-need-connection" variant="muted" style={styles.note}>
          {NEEDS_CONNECTION}
        </Text>
      )}
      {line !== null && (
        <Text testID="requests-said" variant="muted" style={styles.note}>
          {line}
        </Text>
      )}
    </View>
  );
}

export function RealCrewTab() {
  const { crawl, members } = useRealCrawl();
  const me = useMe();
  // Whoever has a check-in in the stop the crew is at, this person's own unsent one included.
  // It is all the app knows of where a member is until live location is built.
  const current = useStopsOfRealCrawl()?.current ?? null;
  const withTheCrew = new Set(current?.people.map((one) => one.personId));
  const iAmAdmin = members.some((member) => member.personId === me?.personId && member.isAdmin);
  const invite = () =>
    router.push({ pathname: '/crawl/[crawlId]/invite', params: { crawlId: crawl.id } });
  // A fixture is chosen by the address alone: the sheet's address has to name it again, or the
  // sheet and the tabs beneath it would read the device's own database.
  const { fixture } = useGlobalSearchParams<{ fixture?: string }>();
  const openMember = (personId: string) =>
    router.push({
      pathname: '/crawl/[crawlId]/member/[personId]',
      params: {
        crawlId: crawl.id,
        personId,
        ...(typeof fixture === 'string' ? { fixture } : {}),
      },
    });
  return (
    <ScrollView contentContainerStyle={styles.crew}>
      <WantsToJoin crawlId={crawl.id} />
      <View style={styles.membersHeader}>
        <Text variant="label" style={styles.fill}>{`Members · ${members.length}`}</Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Invite"
          hitSlop={8}
          {...webKeyActivation('link', invite)}
          onPress={invite}
        >
          <GradientText accessible={false} style={styles.link}>
            Invite
          </GradientText>
        </Pressable>
      </View>
      <Card className="py-1">
        {members.map((member, index) => {
          const name = member.name ?? NO_NAME;
          const isWithTheCrew = withTheCrew.has(member.personId);
          const row = (
            <View style={styles.memberRow}>
              <Avatar name={name} />
              <View style={styles.memberText}>
                <Text numberOfLines={1} style={styles.name}>
                  {name}
                </Text>
                {isWithTheCrew && (
                  <Text numberOfLines={1} style={styles.status}>
                    {WITH_THE_CREW}
                  </Text>
                )}
              </View>
              {member.isAdmin && <Pill label="Admin" />}
            </View>
          );
          // A row is a button only where its sheet has something to offer: for an admin, on a
          // member who is no admin. Nothing touches another admin, and nothing here is for
          // oneself.
          const opens = iAmAdmin && !member.isAdmin;
          return (
            <View key={member.personId} testID="member-row">
              {index > 0 && <View style={styles.separator} />}
              {opens ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isWithTheCrew ? `${name}, ${WITH_THE_CREW}` : name}
                  accessibilityHint="Make admin, or remove from the crawl"
                  onPress={() => openMember(member.personId)}
                  style={styles.memberButton}
                >
                  {row}
                  <ChevronRight size={18} color={colors.mutedForeground} />
                </Pressable>
              ) : (
                row
              )}
            </View>
          );
        })}
      </Card>
      <View style={styles.bottom}>
        <Button
          variant="outline"
          icon={Settings}
          gradientIcon
          label=""
          accessibilityLabel="Crawl settings"
          onPress={() =>
            router.push({ pathname: '/crawl/[crawlId]/settings', params: { crawlId: crawl.id } })
          }
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // The strip floats over the top of the map.
  overMap: { position: 'absolute', top: 4, left: 12, right: 12 },
  overChat: { paddingHorizontal: 16 },
  lines: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    gap: 9,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  log: { alignSelf: 'center', maxWidth: '100%' },
  logText: { fontFamily: fonts.body, fontSize: 11.5, color: colors.mutedForeground },
  crew: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 16, gap: 10 },
  membersHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  link: { fontFamily: fonts.bodySemibold, fontSize: 14 },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 9,
    flexShrink: 1,
    minWidth: 0,
  },
  memberButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  name: { flexShrink: 1, minWidth: 0, fontFamily: fonts.bodySemibold, fontSize: 14.5 },
  memberText: { flexShrink: 1, minWidth: 0 },
  status: { fontFamily: fonts.body, fontSize: 12.5, color: colors.mutedForeground, marginTop: 1 },
  requests: { gap: 10, marginBottom: 6 },
  requestRow: { paddingVertical: 9 },
  requestTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  requestName: { flex: 1 },
  // Indented to the name: past the avatar and the gap.
  removed: {
    fontFamily: fonts.body,
    fontSize: 12.5,
    color: colors.mutedForeground,
    marginLeft: 46,
    marginTop: 1,
  },
  note: { fontSize: 12.5 },
  separator: { height: 1, backgroundColor: colors.border, marginHorizontal: -16 },
  bottom: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 6 },
});
