import { router } from 'expo-router';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BackButton } from '@/components/BackButton';
import { SosBanner } from '@/components/SosBanner';
import { Pill, SosPill } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { useOffline } from '@/data/online';
import { colors } from '@/theme/tokens';

type Props =
  // `onSos` opens the SOS screen. Without it there is no SOS pill and no SOS banner: a crawl from
  // the database has neither until SOS is built.
  { name: string; mode: 'member'; onSos?: () => void } | { name: string; mode: 'observer' };

function Name({ children }: { children: string }) {
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text variant="title" numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}

// Member: back to Crawls, the name, "Offline" while there is no connection, and the SOS pill.
// Observer: the name and "observing".
export function CrawlTitleRow(props: Props) {
  const offline = useOffline();
  const onSos = props.mode === 'member' ? props.onSos : undefined;
  return (
    <SafeAreaView edges={['top']} style={{ backgroundColor: colors.background }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 20,
          paddingTop: 6,
          paddingBottom: 12,
        }}
      >
        {props.mode === 'member' ? (
          <>
            <BackButton onPress={() => router.dismissTo('/crawls')} />
            <Name>{props.name}</Name>
            {offline && (
              <View style={{ flexShrink: 0 }}>
                <Pill label="Offline" />
              </View>
            )}
            {onSos && (
              <View style={{ flexShrink: 0 }}>
                <SosPill onPress={onSos} />
              </View>
            )}
          </>
        ) : (
          <>
            <Name>{props.name}</Name>
            <Pill label="observing" />
          </>
        )}
      </View>
      {onSos ? <SosBanner /> : null}
    </SafeAreaView>
  );
}
