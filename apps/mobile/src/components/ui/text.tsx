import { cn } from '@/lib/utils';
import { fonts } from '@/theme/tokens';
import * as React from 'react';
import { Text as RNText, type TextProps } from 'react-native';

type TextVariant = 'display' | 'title' | 'body' | 'muted' | 'label';

// Class names carry the look in the app; the style carries the same font and
// size so they are also observable in Jest, where className is not computed.
const variants: Record<
  TextVariant,
  { className: string; style: { fontFamily: string; fontSize: number; letterSpacing?: number } }
> = {
  display: {
    className: 'font-display text-foreground text-[22px]',
    style: { fontFamily: fonts.display, fontSize: 22 },
  },
  title: {
    className: 'font-display text-foreground text-base',
    style: { fontFamily: fonts.display, fontSize: 16 },
  },
  body: {
    className: 'font-body text-foreground text-[15px]',
    style: { fontFamily: fonts.body, fontSize: 15 },
  },
  muted: {
    className: 'font-body text-muted-foreground text-[13px]',
    style: { fontFamily: fonts.body, fontSize: 13 },
  },
  label: {
    className: 'font-label text-muted-foreground text-[10.5px] uppercase tracking-[1px]',
    style: { fontFamily: fonts.label, fontSize: 10.5, letterSpacing: 1 },
  },
};

function Text({
  variant = 'body',
  className,
  style,
  ...props
}: TextProps & { variant?: TextVariant; className?: string }) {
  const v = variants[variant];
  return (
    <RNText
      className={cn(v.className, className)}
      style={[v.style, variant === 'label' && { textTransform: 'uppercase' }, style]}
      {...props}
    />
  );
}

export { Text };
export type { TextVariant };
