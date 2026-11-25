export interface MailProvider {
  name: string;
  url: string;
}

const GOOGLE: MailProvider = { name: 'Gmail', url: 'https://mail.google.com/' };
const MICROSOFT: MailProvider = { name: 'Outlook', url: 'https://outlook.live.com/mail/' };
const YAHOO: MailProvider = { name: 'Yahoo Mail', url: 'https://mail.yahoo.com/' };
const ICLOUD: MailProvider = { name: 'iCloud Mail', url: 'https://www.icloud.com/mail' };
const PROTON: MailProvider = { name: 'Proton Mail', url: 'https://mail.proton.me/' };
const ZOHO: MailProvider = { name: 'Zoho Mail', url: 'https://mail.zoho.com/' };
const YANDEX: MailProvider = { name: 'Yandex Mail', url: 'https://mail.yandex.com/' };
const AOL: MailProvider = { name: 'AOL Mail', url: 'https://mail.aol.com/' };

const PROVIDERS_BY_DOMAIN: Record<string, MailProvider> = {
  'gmail.com': GOOGLE,
  'googlemail.com': GOOGLE,
  'outlook.com': MICROSOFT,
  'hotmail.com': MICROSOFT,
  'live.com': MICROSOFT,
  'msn.com': MICROSOFT,
  'yahoo.com': YAHOO,
  'ymail.com': YAHOO,
  'icloud.com': ICLOUD,
  'me.com': ICLOUD,
  'mac.com': ICLOUD,
  'proton.me': PROTON,
  'protonmail.com': PROTON,
  'pm.me': PROTON,
  'zoho.com': ZOHO,
  'yandex.com': YANDEX,
  'yandex.ru': YANDEX,
  'aol.com': AOL,
};

export function detectMailProvider(email: string): MailProvider | null {
  const at = email.lastIndexOf('@');
  if (at < 0) return null;
  return (
    PROVIDERS_BY_DOMAIN[
      email
        .slice(at + 1)
        .trim()
        .toLowerCase()
    ] ?? null
  );
}
