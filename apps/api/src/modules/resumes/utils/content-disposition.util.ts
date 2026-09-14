function createDisposition(
  filename: string,
  type: 'attachment' | 'inline',
): string {
  const safe = filename.replace(/[\r\n]/g, '').trim() || 'resume.pdf';
  const fallback = safe.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

export function createAttachmentDisposition(filename: string): string {
  return createDisposition(filename, 'attachment');
}

export function createInlineDisposition(filename: string): string {
  return createDisposition(filename, 'inline');
}
