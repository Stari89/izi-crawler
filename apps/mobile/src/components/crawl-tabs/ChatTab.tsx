import { ArrowUp, Image as ImageIcon, MapPin } from 'lucide-react-native';
import * as React from 'react';
import {
  type HostInstance,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { CrewStrip } from '@/components/CrewStrip';
import { Avatar } from '@/components/ui/avatar';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { Pill } from '@/components/ui/pill';
import { Sunset } from '@/components/ui/sunset';
import { RISE } from '@/components/ui/tab-bar';
import { Text } from '@/components/ui/text';
import { me, type ChatLine, type Crawl } from '@/sample';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

import { openStop, openStopsTab } from './stop-link';

type Props = { crawl: Crawl; mode: 'member' | 'observer' };

function LogLine({ line, onStop }: { line: ChatLine; onStop: (stopId: string) => void }) {
  const { stopId } = line;
  if (stopId) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => onStop(stopId)}
        style={[styles.log, styles.logTap]}
      >
        <GradientIcon icon={MapPin} size={18} />
        <Text style={styles.logText}>{line.text}</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.log}>
      <Text style={styles.logText}>{line.text}</Text>
    </View>
  );
}

function ChatRow({
  line,
  mode,
  onStop,
}: {
  line: ChatLine;
  mode: Props['mode'];
  onStop: (stopId: string) => void;
}) {
  if (line.kind === 'log') return <LogLine line={line} onStop={onStop} />;
  const author = line.author ?? '';
  // Only a member is "me": an observer who opens the link is not that user.
  const mine = mode === 'member' && author === me.name;
  if (mine) {
    return (
      <View style={[styles.msg, styles.msgMe]}>
        {line.kind === 'photo' ? (
          <View style={styles.photo}>
            <Text style={styles.photoText}>{line.text}</Text>
          </View>
        ) : (
          <View style={[styles.bubble, styles.bubbleMe]}>
            <Sunset style={[StyleSheet.absoluteFill, { opacity: 0.22 }]} />
            <Text style={styles.body}>{line.text}</Text>
          </View>
        )}
      </View>
    );
  }
  return (
    <View style={styles.msg}>
      <Avatar name={author} size="sm" />
      {line.kind === 'photo' ? (
        <View style={styles.photo}>
          <Text style={styles.photoText}>{line.text}</Text>
        </View>
      ) : (
        <View style={[styles.bubble, styles.bubbleOther]}>
          <View style={styles.who}>
            <Text numberOfLines={1} style={styles.name}>
              {author}
            </Text>
            {line.observer && <Pill label="observer" />}
          </View>
          <Text style={styles.body}>{line.text}</Text>
        </View>
      )}
    </View>
  );
}

export function ChatTab({ crawl, mode }: Props) {
  const member = mode === 'member';
  const ios = Platform.OS === 'ios';
  const [offset, setOffset] = React.useState(0);
  const [keyboardOpen, setKeyboardOpen] = React.useState(false);
  const ref = React.useRef<HostInstance>(null);

  // iOS only. The keyboard view pads itself by the keyboard's overlap, measured from its parent,
  // so the offset is how far its top is from the window's top (safe area and title row).
  const measure = () => {
    ref.current?.measureInWindow((_x, windowY) => {
      if (Number.isFinite(windowY)) setOffset(Math.max(0, windowY));
    });
  };

  // While the keyboard is up the round button is behind it, so the composer needs no extra room.
  React.useEffect(() => {
    if (!ios) return;
    const show = Keyboard.addListener('keyboardWillShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [ios]);

  return (
    <View ref={ref} style={styles.container} onLayout={ios ? measure : undefined}>
      <KeyboardAvoidingView
        testID="chat-keyboard-view"
        style={styles.container}
        behavior={ios ? 'padding' : undefined}
        keyboardVerticalOffset={ios ? offset : undefined}
      >
        <View style={styles.strip}>
          <CrewStrip
            line={crawl.crewLine}
            detail={crawl.nextLine}
            onPress={() => openStopsTab(mode, crawl.id)}
          />
        </View>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.lines}>
          {crawl.chat.map((line) => (
            <ChatRow
              key={line.id}
              line={line}
              mode={mode}
              onStop={(stopId) => openStop(mode, crawl.id, stopId)}
            />
          ))}
        </ScrollView>
        {member ? (
          <View
            testID="composer"
            style={[styles.composer, { paddingBottom: keyboardOpen ? 8 : RISE + 8 }]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add a photo"
              onPress={() => {}}
              style={[styles.round, styles.roundPlain]}
            >
              <GradientIcon icon={ImageIcon} size={18} />
            </Pressable>
            <TextInput
              placeholderTextColor={colors.mutedForeground}
              placeholder="Message"
              style={styles.input}
            />
            <Pressable accessibilityRole="button" accessibilityLabel="Send" onPress={() => {}}>
              <Sunset testID="send-button-fill" style={[styles.round, styles.sendFill]}>
                <ArrowUp size={18} strokeWidth={2.4} color={colors.white} />
              </Sunset>
            </Pressable>
          </View>
        ) : (
          <View style={styles.readonly}>
            <Text style={styles.readonlyText}>Observers can't write in this crawl.</Text>
          </View>
        )}
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  strip: { paddingHorizontal: 16 },
  scroll: { flex: 1 },
  lines: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    gap: 9,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  log: {
    alignSelf: 'center',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  logTap: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  logText: { flexShrink: 1, fontFamily: fonts.body, fontSize: 11.5, color: colors.mutedForeground },
  msg: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, maxWidth: '84%' },
  msgMe: { alignSelf: 'flex-end' },
  bubble: {
    flexShrink: 1,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 8,
    paddingHorizontal: 12,
    overflow: 'hidden',
  },
  bubbleOther: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomRightRadius: 16,
    borderBottomLeftRadius: 5,
  },
  bubbleMe: {
    borderColor: withAlpha(colors.white, 0.14),
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 5,
  },
  who: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  name: {
    fontFamily: fonts.bodySemibold,
    fontSize: 11.5,
    color: colors.mutedForeground,
    flexShrink: 1,
  },
  body: { fontFamily: fonts.body, fontSize: 14, lineHeight: 19 },
  photo: {
    width: 170,
    height: 84,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.cardRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoText: { fontFamily: fonts.body, fontSize: 11.5, color: colors.mutedForeground },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
    paddingHorizontal: 12,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  round: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
  },
  sendFill: { borderColor: withAlpha(colors.white, 0.32) },
  roundPlain: { backgroundColor: colors.card, borderColor: colors.border },
  input: {
    flex: 1,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingVertical: 10,
    paddingHorizontal: 14,
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.foreground,
  },
  readonly: { paddingVertical: 14, borderTopWidth: 1, borderColor: colors.border },
  readonlyText: {
    textAlign: 'center',
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.mutedForeground,
  },
});
