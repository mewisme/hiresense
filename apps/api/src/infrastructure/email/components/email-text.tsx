import { Text } from 'react-email';
import type { ComponentProps } from 'react';
import { emailTheme, joinClasses, paint, textBase } from '../theme/email-theme';

export type EmailTextVariant = 'body' | 'muted' | 'small';

const variants = {
  body: { fg: 'foreground', ...emailTheme.type.body },
  muted: { fg: 'mutedForeground', ...emailTheme.type.body },
  small: { fg: 'mutedForeground', ...emailTheme.type.small },
} as const;

export type EmailTextProps = Omit<ComponentProps<typeof Text>, 'color'> & {
  variant?: EmailTextVariant;
};

export function EmailText({
  variant = 'body',
  className,
  style,
  ...props
}: EmailTextProps) {
  const v = variants[variant];
  const color = paint({ fg: v.fg });
  return (
    <Text
      {...props}
      className={joinClasses(color.className, className)}
      style={{
        ...textBase,
        ...color.style,
        fontSize: v.size,
        lineHeight: `${v.line}px`,
        margin: `0 0 ${emailTheme.space[4]}px`,
        ...style,
      }}
    />
  );
}
