import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { CrewStrip } from '@/components/CrewStrip';
import type { ChatLine, Crawl } from '@/sample';

import { openStop } from './stop-link';

type Props = { crawl: Crawl; mode: 'member' | 'observer' };

function ChatRow({ line, onStop }: { line: ChatLine; onStop: (stopId: string) => void }) {
  if (line.kind === 'log') {
    const { stopId } = line;
    if (stopId) {
      return (
        <Pressable accessibilityRole="button" onPress={() => onStop(stopId)}>
          <Text style={styles.log}>{line.text}</Text>
        </Pressable>
      );
    }
    return <Text style={styles.log}>{line.text}</Text>;
  }
  const author = line.observer ? `${line.author} · observer` : line.author;
  if (line.kind === 'photo') {
    return (
      <View style={styles.photo}>
        <Text>{line.text}</Text>
      </View>
    );
  }
  return (
    <View style={styles.message}>
      <Text style={styles.author}>{author}</Text>
      <Text>{line.text}</Text>
    </View>
  );
}

export function ChatTab({ crawl, mode }: Props) {
  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.lines}>
        <CrewStrip
          crawl={crawl}
          onPress={() => {
            // The observer's Stops tab is /observe/[crawlId]/stops, which Task 7 adds.
            if (mode === 'member') {
              router.navigate({
                pathname: '/crawl/[crawlId]/stops',
                params: { crawlId: crawl.id },
              });
            }
          }}
        />
        {crawl.chat.map((line) => (
          <ChatRow
            key={line.id}
            line={line}
            onStop={(stopId) => openStop(mode, crawl.id, stopId)}
          />
        ))}
      </ScrollView>
      {mode === 'member' ? (
        <View style={styles.field}>
          <Pressable accessibilityRole="button" accessibilityLabel="Add a photo" onPress={() => {}}>
            <Text>Photo</Text>
          </Pressable>
          <TextInput placeholder="Message" style={styles.input} />
        </View>
      ) : (
        <Text style={styles.field}>Only members can write.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  lines: { padding: 16, gap: 8 },
  log: { color: '#666' },
  author: { fontWeight: '600' },
  message: { gap: 2 },
  photo: {
    height: 80,
    width: '60%',
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  field: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderTopWidth: 1 },
  input: { flex: 1, borderWidth: 1, padding: 8 },
});
