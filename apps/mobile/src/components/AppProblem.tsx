import { CircleAlert, type LucideIcon } from 'lucide-react-native';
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
  // The icon in the circle; an alert when left out.
  icon?: LucideIcon;
  // The button is the screen's one way on, not a second try: it is drawn as the main button.
  isMainAction?: boolean;
};

// A full-screen message for when there is nothing else to show: the app's data did not open, a
// screen failed, or (in a browser) the app is open in another tab. Not red: red is for SOS.
export function AppProblem({
  title,
  detail,
  hint,
  retryLabel,
  onRetry,
  icon: Icon = CircleAlert,
  isMainAction = false,
}: AppProblemProps) {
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
        <Icon size={30} color={colors.mutedForeground} />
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
        // As wide as a phone at most: on a wide window a full-width button reads as a banner.
        <View style={{ marginTop: 8, width: '100%', maxWidth: 420 }}>
          <Button
            variant={isMainAction ? 'primary' : 'outline'}
            label={retryLabel ?? 'Try again'}
            onPress={onRetry}
          />
        </View>
      )}
    </View>
  );
}
