/**
 * Renders every email fixture to final HTML + plain text on disk.
 *
 *   pnpm emails:render                       all fixtures -> ../../.local/qa/emails
 *   pnpm emails:render --list                list fixture ids
 *   pnpm emails:render --template <id>       one fixture
 *   pnpm emails:render --outDir <path>       custom output directory
 *
 * Output is the exact HTML/text the renderer hands to the email provider.
 * Nothing here sends email.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { emailFixtures, findFixture, renderFixture } from './email-fixtures';

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  if (process.argv.includes('--list')) {
    for (const fixture of emailFixtures) console.log(fixture.id);
    return;
  }

  const templateId = option('template');
  const fixtures = templateId ? [findFixture(templateId)] : emailFixtures;
  const outDir = resolve(
    option('outDir') ?? join('..', '..', '.local', 'qa', 'emails'),
  );
  mkdirSync(outDir, { recursive: true });

  const manifest = [];
  for (const fixture of fixtures) {
    const rendered = await renderFixture(fixture);
    const htmlFile = `${fixture.id}.html`;
    const textFile = `${fixture.id}.txt`;
    writeFileSync(join(outDir, htmlFile), rendered.html);
    writeFileSync(join(outDir, textFile), rendered.text);
    manifest.push({
      id: fixture.id,
      locale: fixture.locale,
      template: fixture.template,
      edge: fixture.edge,
      htmlFile,
      textFile,
      subject: rendered.subject,
    });
  }
  if (!templateId) {
    writeFileSync(
      join(outDir, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
  }
  console.log(`Rendered ${manifest.length} email(s) to ${outDir}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
