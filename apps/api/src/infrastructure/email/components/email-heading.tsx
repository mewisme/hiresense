import { Heading } from 'react-email';
import type { ComponentProps } from 'react';
import { emailTheme, joinClasses, paint, textBase } from '../theme/email-theme';

export type EmailHeadingVariant = 'display' | 'title' | 'section';

export type EmailHeadingProps = Omit<ComponentProps<typeof Heading>, 'as'> & {
  variant?: EmailHeadingVariant;
};

/** display/title render the single h1; section renders h2. */
export function EmailHeading({
  variant = 'title',
  className,
  style,
  ...props
}: EmailHeadingProps) {
  const color = paint({ fg: 'foreground' });
  const isSection = variant === 'section';
  const size = isSection ? emailTheme.type.h2 : emailTheme.type.h1;
  return (
    <Heading
      {...props}
      as={isSection ? 'h2' : 'h1'}
      className={joinClasses(color.className, className)}
      style={{
        ...textBase,
        ...color.style,
        fontFamily:
          variant === 'display'
            ? emailTheme.font.display
            : emailTheme.font.sans,
        fontWeight: variant === 'display' ? 400 : 600,
        fontSize: size.size,
        lineHeight: `${size.line}px`,
        margin: `0 0 ${emailTheme.space[4]}px`,
        ...style,
      }}
    />
  );
}
