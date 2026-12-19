import * as React from 'react';
import { View } from 'react-native';

import { Card } from '@/components/ui/card';
import { colors } from '@/theme/tokens';

// One card whose children are rows, split by hairlines.
export function CardRows({ children, testID }: { children?: React.ReactNode; testID?: string }) {
  const rows = React.Children.toArray(children);
  return (
    <Card testID={testID} className="py-0">
      {rows.map((row, i) => (
        <React.Fragment key={(row as React.ReactElement).key ?? i}>
          {i > 0 ? (
            <View
              testID="card-rows-divider"
              style={{ height: 1, backgroundColor: colors.border }}
            />
          ) : null}
          {row}
        </React.Fragment>
      ))}
    </Card>
  );
}
