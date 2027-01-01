import { X } from 'lucide-react-native';
import { View } from 'react-native';

import { IconButton } from '@/components/IconButton';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { fonts } from '@/theme/tokens';

// The one thing left of a crawl the person was removed from: its name, and that they were
// removed. It stays until its close button is pressed. Plain, with no colour: red is for SOS.
export function RemovalNotice({ name, onClose }: { name: string; onClose: () => void }) {
  return (
    <Card testID="removal-notice">
      <View className="flex-row items-center gap-3">
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            variant="body"
            numberOfLines={2}
            style={{ fontFamily: fonts.bodySemibold, fontSize: 14 }}
          >
            {name}
          </Text>
          <Text variant="muted">You were removed from this crawl</Text>
        </View>
        <IconButton icon={X} label={`Close the notice about ${name}`} onPress={onClose} />
      </View>
    </Card>
  );
}
