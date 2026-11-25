import { Column, Row, Section } from 'react-email';
import { Fragment, type ComponentProps, type ReactNode } from 'react';
import { EmailText } from './email-text';
import {
  emailTheme,
  joinClasses,
  paint,
  textBase,
  toneStyles,
  type Tone,
} from '../theme/email-theme';

/** Turn newlines in plain strings into <br />, which survive plain-text conversion. */
function withLineBreaks(children: ReactNode): ReactNode {
  if (typeof children !== 'string') return children;
  return children.split(/\r?\n/).map((line, index) => (
    <Fragment key={index}>
      {index > 0 ? <br /> : null}
      {line}
    </Fragment>
  ));
}

export type EmailInfoBlockProps = Omit<
  ComponentProps<typeof Section>,
  'title'
> & {
  tone?: Tone;
  title?: string;
  children: ReactNode;
};

/** Callout for feedback, schedules and operational alerts. */
export function EmailInfoBlock({
  tone = 'neutral',
  title,
  className,
  style,
  children,
  ...props
}: EmailInfoBlockProps) {
  const t = toneStyles[tone];
  const surface = paint({ bg: t.bg, border: t.border });
  const heading = paint({ fg: t.fg });
  return (
    <Section
      {...props}
      className={joinClasses(surface.className, className)}
      style={{
        ...surface.style,
        borderStyle: 'solid',
        borderWidth: 0,
        borderLeftWidth: 4,
        borderRadius: emailTheme.radius.md,
        borderCollapse: 'separate',
        marginBottom: emailTheme.space[6],
        ...style,
      }}
    >
      <Row>
        <Column style={{ padding: emailTheme.space[4] }}>
          {title ? (
            <p
              className={heading.className}
              style={{
                ...textBase,
                ...heading.style,
                margin: `0 0 ${emailTheme.space[2]}px`,
                fontSize: emailTheme.type.small.size,
                lineHeight: `${emailTheme.type.small.line}px`,
                fontWeight: 600,
              }}
            >
              {title}
            </p>
          ) : null}
          <EmailText style={{ marginBottom: 0 }}>
            {withLineBreaks(children)}
          </EmailText>
        </Column>
      </Row>
    </Section>
  );
}
