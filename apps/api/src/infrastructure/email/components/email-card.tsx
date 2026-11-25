import { Column, Row, Section } from 'react-email';
import type { ComponentProps } from 'react';
import { emailTheme, joinClasses, paint } from '../theme/email-theme';

export type EmailCardProps = ComponentProps<typeof Section>;

/** Neutral bordered surface for grouped facts (position, company, status). */
export function EmailCard({
  className,
  style,
  children,
  ...props
}: EmailCardProps) {
  const surface = paint({ bg: 'surface2', border: 'border' });
  return (
    <Section
      {...props}
      className={joinClasses(surface.className, className)}
      style={{
        ...surface.style,
        borderStyle: 'solid',
        borderWidth: 1,
        borderRadius: emailTheme.radius.lg,
        borderCollapse: 'separate',
        marginBottom: emailTheme.space[6],
        ...style,
      }}
    >
      <Row>
        <Column style={{ padding: emailTheme.space[5] }}>{children}</Column>
      </Row>
    </Section>
  );
}
