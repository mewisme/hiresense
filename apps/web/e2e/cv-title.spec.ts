import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';

/**
 * CV naming: upload needs no name, the temporary file name becomes the suggested title when the
 * parse succeeds, and the manager rename/reset flow sends the documented PATCH bodies. Transport
 * is mocked at the browser boundary; nothing touches a real database.
 */

const RESUME_ID = 'resume00001';
const VERSION_ID = 'version0001';
const FILE_NAME = 'Nguyen Van A.pdf';
const SUGGESTED = 'Frontend Developer – React';

interface ResumeState {
  name: string;
  suggestedName: string | null;
  nameIsCustom: boolean;
}

interface ServerState {
  resume: ResumeState | null;
  parseStatus: 'PENDING' | 'SUCCEEDED';
  uploadBodies: string[];
  patchBodies: unknown[];
}

async function setLocale(context: BrowserContext, locale: 'vi' | 'en') {
  await context.addCookies([
    { name: 'NEXT_LOCALE', value: locale, domain: 'localhost', path: '/' },
  ]);
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function listItem(state: ServerState) {
  return {
    id: RESUME_ID,
    ...state.resume,
    isDefault: true,
    currentVersionId: VERSION_ID,
    currentVersion: {
      id: VERSION_ID,
      versionNo: 1,
      createdAt: '2026-11-18T08:00:00.000Z',
      file: { originalFilename: FILE_NAME, sizeBytes: '2048' },
    },
    createdAt: '2026-11-18T08:00:00.000Z',
    updatedAt: '2026-11-18T08:00:00.000Z',
  };
}

async function installServer(page: Page): Promise<ServerState> {
  const state: ServerState = {
    resume: null,
    parseStatus: 'PENDING',
    uploadBodies: [],
    patchBodies: [],
  };

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();

    if (pathname === '/api/candidates/me')
      return json(route, {
        id: 'candidate-qa',
        userId: 'user-qa',
        fullName: 'Nguyen Van A',
        phone: null,
        headline: null,
        summary: null,
        city: null,
        region: null,
        countryCode: null,
        timezone: 'Asia/Ho_Chi_Minh',
        experienceMonthsDeclared: null,
        portfolioUrl: null,
        githubUrl: null,
        linkedinUrl: null,
      });
    if (pathname === '/api/auth/me')
      return json(route, {
        user: {
          id: 'user-qa',
          email: 'candidate@example.com',
          avatarUrl: null,
          roles: ['CANDIDATE'],
          workspaces: ['candidate'],
        },
        sessionId: 'Session00001',
      });
    if (pathname === '/api/resumes' && method === 'GET')
      return json(route, state.resume ? [listItem(state)] : []);
    if (pathname === '/api/resumes' && method === 'POST') {
      state.uploadBodies.push(request.postData() ?? '');
      state.resume = { name: 'Nguyen Van A', suggestedName: null, nameIsCustom: false };
      return json(route, {
        ...listItem(state),
        version: { id: VERSION_ID, versionNo: 1, createdAt: '2026-11-18T08:00:00.000Z' },
      });
    }
    if (pathname === `/api/resumes/${RESUME_ID}` && method === 'GET')
      return json(route, {
        id: RESUME_ID,
        ...state.resume,
        isDefault: true,
        currentVersionId: VERSION_ID,
        versions: [
          {
            id: VERSION_ID,
            versionNo: 1,
            createdAt: '2026-11-18T08:00:00.000Z',
            file: {
              originalFilename: FILE_NAME,
              mimeType: 'application/pdf',
              sizeBytes: '2048',
              sha256: 'x',
              status: 'ACTIVE',
            },
          },
        ],
        createdAt: '2026-11-18T08:00:00.000Z',
        updatedAt: '2026-11-18T08:00:00.000Z',
      });
    if (pathname === `/api/resumes/${RESUME_ID}/name` && method === 'PATCH') {
      const body = request.postDataJSON() as { name: string | null };
      state.patchBodies.push(body);
      if (state.resume)
        state.resume =
          body.name === null
            ? {
                ...state.resume,
                nameIsCustom: false,
                name: state.resume.suggestedName ?? 'Nguyen Van A',
              }
            : { ...state.resume, nameIsCustom: true, name: body.name };
      return json(route, { id: RESUME_ID, ...state.resume });
    }
    if (pathname.endsWith(`/versions/${VERSION_ID}/parse-runs`) && method === 'POST')
      return json(route, parseRun(state), 202);
    if (pathname.endsWith(`/versions/${VERSION_ID}/parse-runs/latest`))
      return json(route, parseRun(state));
    return json(route, { message: 'not mocked' }, 404);
  });
  return state;
}

function parseRun(state: ServerState) {
  return {
    id: 'parse0000001',
    status: state.parseStatus,
    detectedLanguage: null,
    errorCode: null,
    errorMessage: null,
    pipeline: { code: 'resume-parser-v4.3', semanticVersion: '4.3.0' },
    result: null,
    progress: null,
  };
}

test.describe('CV title and rename', () => {
  test('upload sends no name, shows the file name, then the suggested title after parsing', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    await setLocale(context, 'vi');
    const state = await installServer(page);

    await page.goto('/candidate/resumes');
    await expect(page.locator('#resumeFile')).toBeVisible();
    await expect(page.locator('#resumeName')).toHaveCount(0);
    await expect(
      page.getByText('Tên CV sẽ được gợi ý sau khi phân tích; bạn có thể đổi sau.'),
    ).toBeVisible();

    await page.locator('#resumeFile').setInputFiles({
      name: FILE_NAME,
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7\n%fixture\n%%EOF'),
    });
    await page.getByRole('button', { name: 'Tải lên hồ sơ' }).click();

    await expect(page.getByText('Nguyen Van A', { exact: true })).toBeVisible();
    expect(state.uploadBodies).toHaveLength(1);
    expect(state.uploadBodies[0]).not.toContain('name="name"');
    expect(state.uploadBodies[0]).toContain('name="file"');

    // The parse finishes server-side; the pending-run safety poll picks the new title up.
    state.parseStatus = 'SUCCEEDED';
    state.resume = { name: SUGGESTED, suggestedName: SUGGESTED, nameIsCustom: false };
    await expect(page.getByText(SUGGESTED, { exact: true })).toBeVisible({ timeout: 40_000 });
  });

  test('manager saves a custom name and resets to the suggestion', async ({ page, context }) => {
    await setLocale(context, 'vi');
    const state = await installServer(page);
    state.parseStatus = 'SUCCEEDED';
    state.resume = { name: SUGGESTED, suggestedName: SUGGESTED, nameIsCustom: false };

    await page.goto('/candidate/resumes');
    await page.getByRole('button', { name: 'Quản lý' }).click();
    const input = page.locator(`#resume-name-${RESUME_ID}`);
    await expect(input).toHaveValue(SUGGESTED);
    await expect(page.getByText(`Gợi ý từ CV của bạn: ${SUGGESTED}`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dùng tên gợi ý' })).toHaveCount(0);

    await input.fill('  Hồ sơ của tôi  ');
    await page.getByRole('button', { name: 'Lưu tên' }).click();
    await expect(page.getByRole('button', { name: 'Dùng tên gợi ý' })).toBeVisible();
    expect(state.patchBodies).toEqual([{ name: 'Hồ sơ của tôi' }]);
    await expect(input).toHaveValue('Hồ sơ của tôi');

    await page.getByRole('button', { name: 'Dùng tên gợi ý' }).click();
    await expect(page.getByRole('button', { name: 'Dùng tên gợi ý' })).toHaveCount(0);
    expect(state.patchBodies).toEqual([{ name: 'Hồ sơ của tôi' }, { name: null }]);
    await expect(input).toHaveValue(SUGGESTED);
  });

  test('manager rename fits a 390px viewport without horizontal overflow', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'en');
    await page.setViewportSize({ width: 390, height: 844 });
    const state = await installServer(page);
    state.parseStatus = 'SUCCEEDED';
    state.resume = {
      name: 'Senior Frontend Developer – React, TypeScript and design systems',
      suggestedName: 'Senior Frontend Developer – React, TypeScript and design systems',
      nameIsCustom: false,
    };

    await page.goto('/candidate/resumes');
    await page.getByRole('button', { name: 'Manage' }).click();
    await expect(page.locator(`#resume-name-${RESUME_ID}`)).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: '../../.local/qa/cv-title/manager-390.png',
      fullPage: false,
    });
  });
});
