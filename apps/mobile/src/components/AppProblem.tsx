import { CircleAlert } from 'lucide-react-native';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

type AppProblemProps = {
  title: string;
  // What went wrong, in the words it came with.
  detail?: string;
  hint?: string;
  retryLabel?: string;
  onRetry?: () => void;
};

// A full-screen message for a fault that leaves nothing else to show: the app's data did not
// open, or a screen failed. Not red: red is for SOS.
export function AppProblem({ title, detail, hint, retryLabel, onRetry }: AppProblemProps) {
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.background,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 28,
        gap: 12,
      }}
    >
      <View
        style={{
          width: 72,
          height: 72,
          borderRadius: 36,
          backgroundColor: colors.card,
          borderWidth: 1,
          borderColor: colors.border,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <CircleAlert size={30} color={colors.mutedForeground} />
      </View>
      <Text
        accessibilityRole="header"
        style={{ fontFamily: fonts.display, fontSize: 19, textAlign: 'center' }}
      >
        {title}
      </Text>
      {hint !== undefined && (
        <Text variant="muted" style={{ textAlign: 'center' }}>
          {hint}
        </Text>
      )}
      {detail !== undefined && (
        <Text variant="muted" style={{ textAlign: 'center', fontSize: 12.5 }}>
          {detail}
        </Text>
      )}
      {onRetry && (
        <View style={{ marginTop: 8, alignSelf: 'stretch' }}>
          <Button variant="outline" label={retryLabel ?? 'Try again'} onPress={onRetry} />
        </View>
      )}
    </View>
  );
}
