import { Button, Column, Row, Section } from 'react-email';
import type { ComponentProps } from 'react';
import { emailTheme, joinClasses, paint, textBase } from '../theme/email-theme';

export type EmailButtonVariant = 'default' | 'outline';

const variants = {
  default: { bg: 'primary', fg: 'primaryForeground', border: 'primary' },
  outline: { bg: 'card', fg: 'foreground', border: 'mutedForeground' },
} as const;

export type EmailButtonProps = Omit<ComponentProps<typeof Button>, 'href'> & {
  href: string;
  variant?: EmailButtonVariant;
  /** Drop the bottom margin when the button is the last element in its container. */
  flush?: boolean;
};

/**
 * The cell carries background/border so the button stays visible in clients
 * that drop anchor padding (classic Outlook); the anchor carries the text.
 */
export function EmailButton({
  variant = 'default',
  flush = false,
  className,
  style,
  children,
  ...props
}: EmailButtonProps) {
  const v = variants[variant];
  const cell = paint({ bg: v.bg, border: v.border });
  const text = paint({ fg: v.fg });
  return (
    <Section
      align="left"
      style={{ width: 'auto', marginBottom: flush ? 0 : emailTheme.space[6] }}
    >
      <Row>
        <Column
          align="left"
          className={cell.className}
          style={{
            ...cell.style,
            borderStyle: 'solid',
            borderWidth: 1,
            borderRadius: emailTheme.radius.md,
          }}
        >
          <Button
            {...props}
            className={joinClasses(text.className, className)}
            style={{
              ...textBase,
              ...text.style,
              display: 'inline-block',
              padding: `${emailTheme.space[3]}px ${emailTheme.space[6]}px`,
              fontSize: 16,
              lineHeight: '20px',
              fontWeight: 600,
              textDecoration: 'none',
              textAlign: 'center',
              ...style,
            }}
          >
            {children}
          </Button>
        </Column>
      </Row>
    </Section>
  );
}
