import { Link } from 'react-email';
import type { ComponentProps } from 'react';
import { joinClasses, paint, textBase } from '../theme/email-theme';

export type EmailLinkProps = Omit<ComponentProps<typeof Link>, 'href'> & {
  href: string;
};

export function EmailLink({ className, style, ...props }: EmailLinkProps) {
  const color = paint({ fg: 'primary' });
  return (
    <Link
      {...props}
      className={joinClasses(color.className, className)}
      style={{
        ...textBase,
        ...color.style,
        textDecoration: 'underline',
        ...style,
      }}
    />
  );
}
