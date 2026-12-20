import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Check, Phone } from 'lucide-react-native';
import { useEffect, useRef, type RefObject } from 'react';
import { BackHandler, View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { findCrawl, me, resetSampleSos, useSampleSos } from '@/sample';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color';
import { isWeb } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

// Web only: the browser's back button stays on this screen while the SOS is on, as the phone's does.
// Back cannot be cancelled, so the block keeps one extra history entry on top, marked in history.state:
// going back removes it and the block pushes it again. The entry is taken off again when the block goes
// away for real or the page is reloaded with a marked entry on top (a marked entry is never pushed twice).
// `releaseRef` is filled with a function that removes the entry and resolves once the browser is back
// on the screen's own entry; the button calls it first.
// A reload makes the router write a fresh history.state, which loses the mark. The history length at the
// push is kept in the tab's session storage as well: a block that was alive when the page reloaded had its
// entry on top, so a marked entry is on top again if the length is still the same.
const LENGTH_KEY = 'izi-sos-block-length';
const marked = () => !!window.history.state?.sosBlock;
const markedBeforeReload = () =>
  marked() || window.sessionStorage.getItem(LENGTH_KEY) === String(window.history.length);

function WebBackBlock({
  active,
  releaseRef,
}: {
  active: boolean;
  releaseRef: RefObject<(() => Promise<void>) | null>;
}) {
  const removalRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const removingRef = useRef(false);

  useEffect(() => {
    // Takes the marked entry off when it is on top; resolves when the browser has moved.
    const remove = (afterReload = false) =>
      new Promise<void>((resolve) => {
        if (!(afterReload ? markedBeforeReload() : marked()) || removingRef.current) {
          return resolve();
        }
        removingRef.current = true;
        window.sessionStorage.removeItem(LENGTH_KEY);
        const done = () => {
          removingRef.current = false;
          resolve();
        };
        window.addEventListener('popstate', done, { once: true });
        // A browser that never answers must not trap the user on this screen.
        setTimeout(done, 500);
        window.history.go(-1);
      });
    // React's development double run runs the cleanup and the effect again at once: the removal
    // the cleanup schedules is cancelled by the next run.
    clearTimeout(removalRef.current);
    if (!active) {
      // Reloaded with the SOS gone, or the SOS ended: no block, so no marked entry may stay on top.
      void remove(true);
      // Back onto a marked entry later (the SOS ended while the user was elsewhere): the same.
      const onPopState = () => void remove();
      window.addEventListener('popstate', onPopState);
      return () => window.removeEventListener('popstate', onPopState);
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const push = () => {
      if (!marked()) {
        window.history.pushState(
          { ...window.history.state, sosBlock: true },
          '',
          window.location.href,
        );
        window.sessionStorage.setItem(LENGTH_KEY, String(window.history.length));
      }
    };
    // The router writes this screen's URL after the screen mounts; an entry pushed before that would be
    // overwritten by it. So wait until the address bar shows this screen.
    const arm = () => {
      if (!window.location.pathname.endsWith('/sos/sent')) {
        timer = setTimeout(arm, 20);
        return;
      }
      push();
      window.addEventListener('popstate', push);
    };
    arm();
    releaseRef.current = () => {
      clearTimeout(timer);
      window.removeEventListener('popstate', push);
      return remove();
    };
    return () => {
      clearTimeout(timer);
      window.removeEventListener('popstate', push);
      releaseRef.current = null;
      removalRef.current = setTimeout(() => void remove(), 0);
    };
  }, [active, releaseRef]);
  return null;
}

export default function SosSentScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const state = useSampleSos();
  const locked = state.kind === 'mine';
  const releaseBack = useRef<(() => Promise<void>) | null>(null);
  const ending = useRef(false);
  // The way out is "I'm fine, end SOS": Android's back button does nothing while the SOS is on.
  useEffect(() => {
    if (!locked || isWeb) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [locked]);
  if (!crawl) return <NotFound what="Crawl" />;
  // Sample: the first member after the user has already responded.
  const responder = crawl.members[1];
  const waiting = crawl.members.length - 2;
  return (
    <FormScreen pinBottom>
      {isWeb ? <WebBackBlock active={locked} releaseRef={releaseBack} /> : null}
      <Stack.Screen
        options={{ title: 'SOS sent', headerBackVisible: false, gestureEnabled: false }}
      />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: withAlpha(colors.sos, 0.55),
          backgroundColor: withAlpha(colors.sos, 0.12),
          paddingVertical: 12,
          paddingHorizontal: 14,
        }}
      >
        <View
          style={{
            width: 19,
            height: 19,
            borderRadius: 9.5,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: withAlpha(colors.sos, 0.25),
          }}
        >
          <View style={{ width: 9, height: 9, borderRadius: 4.5, backgroundColor: colors.sos }} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>Your SOS is on</Text>
          <Text variant="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
            The crew sees where you are until you end it.
          </Text>
        </View>
      </View>
      <MapPlaceholder
        label="Map: me and the members who share location"
        height={190}
        sosPin={me.name.charAt(0).toUpperCase()}
      />
      <Text variant="label">On their way</Text>
      <CardRows>
        {responder && crawl.sos ? (
          <View
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}
          >
            <Avatar name={responder.name} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
                {responder.name}
              </Text>
              <Text variant="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {crawl.sos.responderLine}
              </Text>
            </View>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: withAlpha(colors.white, 0.2),
            }}
          >
            <Text variant="muted">…</Text>
          </View>
          <Text variant="muted" style={{ flex: 1, minWidth: 0, fontSize: 13.5 }}>
            {`Waiting for the others (${waiting})…`}
          </Text>
        </View>
      </CardRows>
      <View style={{ flex: 1 }} />
      <Button
        label="I'm fine, end SOS"
        icon={Check}
        onPress={() => {
          const endSos = () => {
            // Free the app first, or the lock would send the user straight back here.
            resetSampleSos();
            const map = {
              pathname: '/crawl/[crawlId]/map',
              params: { crawlId: crawl.id },
            } as const;
            if (router.canGoBack()) {
              router.dismissTo(map);
            } else {
              // The lock replaced the stack, so nothing is under this screen: rebuild it.
              router.replace('/crawls');
              router.push(map);
            }
          };
          // Web only: the block's extra history entry goes first.
          if (isWeb) {
            // A second click while the first is still ending the SOS does nothing.
            if (ending.current) return;
            ending.current = true;
            if (releaseBack.current) void releaseBack.current().then(endSos);
            else endSos();
          } else endSos();
        }}
      />
      <Button label="Call 112" icon={Phone} variant="outline" onPress={() => {}} />
    </FormScreen>
  );
}
