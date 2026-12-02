const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const VN_PHONE = /(?<![\d.,+])(?:\+?84|0)(?:[\s.-]?\d){9}(?!\d)/g;

/** Remove e-mail addresses and Vietnamese phone numbers; everything else is kept verbatim. */
export function scrubPii(text: string): string {
  return text.replace(EMAIL, '').replace(VN_PHONE, '');
}
