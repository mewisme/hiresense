import {
  Body,
  Column,
  Container,
  Head,
  Html,
  Link,
  Preview,
  Row,
  Section,
} from 'react-email';
import type { ReactNode } from 'react';
import { emailCopy, type EmailLocale } from '../email-copy';
import {
  emailEnhancementCss,
  emailTheme,
  paint,
  textBase,
} from '../theme/email-theme';
import { EmailLink } from './email-link';
import { EmailText } from './email-text';

export type EmailAudience = 'candidate' | 'admin' | 'verification' | 'account';

export interface EmailLayoutProps {
  locale: EmailLocale;
  /** Document title (the subject line). */
  title: string;
  /** Inbox preview text. */
  preview: string;
  homeUrl: string;
  audience: EmailAudience;
  preferencesUrl?: string;
  children: ReactNode;
}

const footerKey = {
  candidate: 'candidateFooter',
  admin: 'adminFooter',
  verification: 'verificationFooter',
  account: 'accountFooter',
} as const;

/**
 * Static markers that the renderer swaps for the Outlook 600px ghost table.
 * They are fixed trusted markup; dynamic data is always escaped by React.
 */
export const MSO_BOUNDARY_ATTRIBUTE = 'data-hs-mso-boundary';

export function EmailLayout({
  locale,
  title,
  preview,
  homeUrl,
  audience,
  preferencesUrl,
  children,
}: EmailLayoutProps) {
  const copy = emailCopy[locale].layout;
  const page = paint({ bg: 'background', fg: 'foreground' });
  const surface = paint({ bg: 'card', border: 'border' });
  const wordmark = paint({ fg: 'foreground' });

  return (
    <Html lang={locale} dir="ltr">
      <Head>
        <title>{title}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta
          name="format-detection"
          content="telephone=no, date=no, address=no, email=no"
        />
        <meta name="color-scheme" content="light dark" />
        <meta name="supported-color-schemes" content="light dark" />
        <style>{emailEnhancementCss}</style>
      </Head>
      <Body
        className={page.className}
        style={{
          ...page.style,
          margin: 0,
          padding: 0,
          fontFamily: emailTheme.font.sans,
        }}
      >
        <Preview>{preview}</Preview>
        {/* Body copies its style to a wrapper cell without its class, so the
            themed page surface lives in an explicit cell the dark CSS can reach. */}
        <Section className={page.className} style={page.style}>
          <Row>
            <Column>
              <span {...{ [MSO_BOUNDARY_ATTRIBUTE]: 'start' }} />
              <Container
                className="hs-pad-outer"
                style={{
                  maxWidth: emailTheme.width,
                  width: '100%',
                  margin: '0 auto',
                  padding: emailTheme.space[4],
                }}
              >
                <Section>
                  <Row>
                    <Column
                      style={{
                        padding: `${emailTheme.space[2]}px 0 ${emailTheme.space[6]}px`,
                      }}
                    >
                      <Link
                        href={homeUrl}
                        className={wordmark.className}
                        style={{
                          ...wordmark.style,
                          fontFamily: emailTheme.font.display,
                          fontSize: 22,
                          lineHeight: '28px',
                          fontWeight: 600,
                          textDecoration: 'none',
                        }}
                      >
                        {copy.homeLabel}
                      </Link>
                    </Column>
                  </Row>
                </Section>
                <Section
                  className={surface.className}
                  style={{
                    ...surface.style,
                    borderStyle: 'solid',
                    borderWidth: 1,
                    borderRadius: emailTheme.radius.lg,
                    borderCollapse: 'separate',
                  }}
                >
                  <Row>
                    <Column
                      className="hs-pad-card"
                      style={{ padding: emailTheme.space[6] }}
                    >
                      {children}
                    </Column>
                  </Row>
                </Section>
                <Section>
                  <Row>
                    <Column
                      style={{
                        padding: `${emailTheme.space[6]}px ${emailTheme.space[2]}px 0`,
                      }}
                    >
                      <EmailText
                        variant="small"
                        style={{
                          marginBottom: emailTheme.space[2],
                          ...textBase,
                        }}
                      >
                        {copy[footerKey[audience]]}
                      </EmailText>
                      {audience === 'candidate' && preferencesUrl ? (
                        <EmailText variant="small" style={{ marginBottom: 0 }}>
                          <EmailLink href={preferencesUrl}>
                            {copy.preferences}
                          </EmailLink>
                        </EmailText>
                      ) : null}
                    </Column>
                  </Row>
                </Section>
              </Container>
              <span {...{ [MSO_BOUNDARY_ATTRIBUTE]: 'end' }} />
            </Column>
          </Row>
        </Section>
      </Body>
    </Html>
  );
}
