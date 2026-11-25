import type { ComponentProps } from 'react';
import {
  emailTheme,
  joinClasses,
  paint,
  textBase,
  toneStyles,
  type Tone,
} from '../theme/email-theme';

export type EmailBadgeProps = Omit<ComponentProps<'span'>, 'color'> & {
  tone?: Tone;
};

/** Inline status label. The text is the status; colour only reinforces it. */
export function EmailBadge({
  tone = 'neutral',
  className,
  style,
  ...props
}: EmailBadgeProps) {
  const t = toneStyles[tone];
  const colors = paint({ bg: t.bg, fg: t.fg });
  return (
    <span
      {...props}
      className={joinClasses(colors.className, className)}
      style={{
        ...textBase,
        ...colors.style,
        display: 'inline-block',
        padding: `${emailTheme.space[1]}px ${emailTheme.space[3]}px`,
        borderRadius: 999,
        fontSize: 13,
        lineHeight: '18px',
        fontWeight: 600,
        ...style,
      }}
    />
  );
}
