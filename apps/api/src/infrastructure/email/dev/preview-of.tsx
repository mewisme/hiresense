import { buildFixture, findFixture } from './email-fixtures';

/** Preview-server entry for one fixture; used by the files in previews/. */
export function previewOf(id: string) {
  const fixture = findFixture(id);
  function EmailPreview() {
    return buildFixture(fixture).element;
  }
  EmailPreview.displayName = id;
  return EmailPreview;
}
