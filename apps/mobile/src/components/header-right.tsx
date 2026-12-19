import type * as React from 'react';

// A screen's right-hand header button. It travels as a custom option, not as `headerRight`:
// native-stack also mounts `headerRight` in its own hidden native header, so the button would
// exist twice (and have two states).
type WithHeaderRightNode = { headerRightNode?: React.ReactNode };

// Spread into a screen's `options`: `options={{ title, ...headerRightOption(<Button />) }}`.
export function headerRightOption(node: React.ReactNode): WithHeaderRightNode {
  return { headerRightNode: node };
}

// The one place that reads the custom option back. The cast is needed because the navigator's
// option type does not know about it.
export function headerRightNode(options: object): React.ReactNode {
  return (options as WithHeaderRightNode).headerRightNode;
}
