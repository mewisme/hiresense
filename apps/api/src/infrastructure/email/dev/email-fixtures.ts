import type {
  NotificationEmailRenderInput,
  PasswordResetEmailInput,
  RenderedEmail,
  VerificationEmailInput,
} from '../email-contracts';
import type { EmailLocale } from '../email-copy';
import {
  buildNotificationEmail,
  buildPasswordResetEmail,
  buildVerificationEmail,
  renderNotificationEmail,
  renderPasswordResetEmail,
  renderVerificationEmail,
  type BuiltEmail,
} from '../email-renderer';

/**
 * Fixed synthetic data for previews, QA and renderer tests. Nothing here reads
 * the database or the environment, and the token is not a credential.
 */
export const FIXTURE_BASE_URL = 'https://example.test';

const LOCALES: readonly EmailLocale[] = ['vi', 'en'];
const JOB = 'Kỹ sư phần mềm Backend (TypeScript/NestJS)';
const COMPANY = 'Công ty An Việt';
const INTERVIEW = {
  startsAt: new Date('2026-12-01T02:00:00Z'),
  endsAt: new Date('2026-12-01T03:00:00Z'),
  timezone: 'Asia/Ho_Chi_Minh',
};
const APPLICATION_PATH = '/candidate/applications/Applicat0001';
const INTERVIEW_PATH = '/candidate/interviews';
const OPERATIONS_PATH = '/admin/notifications/operations';

export type EmailFixture =
  | {
      id: string;
      locale: EmailLocale;
      template: 'verification';
      edge: boolean;
      input: VerificationEmailInput;
    }
  | {
      id: string;
      locale: EmailLocale;
      template: 'password-reset';
      edge: boolean;
      input: PasswordResetEmailInput;
    }
  | {
      id: string;
      locale: EmailLocale;
      template: 'application' | 'interview' | 'processing-failed';
      edge: boolean;
      input: NotificationEmailRenderInput;
    };

type NotificationInputs = Omit<
  NotificationEmailRenderInput,
  'locale' | 'baseUrl'
>;

const notificationCases: Array<{
  name: string;
  template: 'application' | 'interview' | 'processing-failed';
  input: NotificationInputs;
}> = [
  {
    name: 'application-submitted',
    template: 'application',
    input: {
      type: 'APPLICATION_SUBMITTED',
      jobTitle: JOB,
      companyName: COMPANY,
      targetPath: APPLICATION_PATH,
    },
  },
  {
    name: 'application-withdrawn',
    template: 'application',
    input: {
      type: 'APPLICATION_WITHDRAWN',
      jobTitle: JOB,
      companyName: COMPANY,
      targetPath: APPLICATION_PATH,
    },
  },
  {
    name: 'application-offer',
    template: 'application',
    input: {
      type: 'APPLICATION_STAGE_CHANGED',
      stageCode: 'OFFER',
      jobTitle: JOB,
      companyName: COMPANY,
      targetPath: APPLICATION_PATH,
    },
  },
  {
    name: 'application-hired',
    template: 'application',
    input: {
      type: 'APPLICATION_STAGE_CHANGED',
      stageCode: 'HIRED',
      jobTitle: JOB,
      companyName: COMPANY,
      targetPath: APPLICATION_PATH,
    },
  },
  {
    name: 'application-rejected',
    template: 'application',
    input: {
      type: 'APPLICATION_STAGE_CHANGED',
      stageCode: 'REJECTED',
      rejectionReason:
        'Hồ sơ chưa phù hợp với yêu cầu kinh nghiệm hệ thống phân tán.\nChúng tôi sẽ lưu hồ sơ cho các vị trí phù hợp hơn.',
      jobTitle: JOB,
      companyName: COMPANY,
      targetPath: APPLICATION_PATH,
    },
  },
  {
    name: 'interview-scheduled',
    template: 'interview',
    input: {
      type: 'INTERVIEW_CREATED',
      jobTitle: JOB,
      companyName: COMPANY,
      interview: INTERVIEW,
      targetPath: INTERVIEW_PATH,
    },
  },
  {
    name: 'interview-rescheduled',
    template: 'interview',
    input: {
      type: 'INTERVIEW_RESCHEDULED',
      jobTitle: JOB,
      companyName: COMPANY,
      interview: INTERVIEW,
      targetPath: INTERVIEW_PATH,
    },
  },
  {
    name: 'interview-cancelled',
    template: 'interview',
    input: {
      type: 'INTERVIEW_CANCELLED',
      jobTitle: JOB,
      companyName: COMPANY,
      interview: INTERVIEW,
      targetPath: INTERVIEW_PATH,
    },
  },
  {
    name: 'processing-failed',
    template: 'processing-failed',
    input: {
      type: 'PROCESSING_FAILED',
      errorCode: 'AI_RUN_STALE',
      targetPath: OPERATIONS_PATH,
    },
  },
];

const LONG_RUN = 'Z'.repeat(200);
const LONG_REASON =
  `Ghi chú <b>"quan trọng"</b> & 'đặc biệt'. ${'Phản hồi chi tiết từ nhà tuyển dụng. '.repeat(56)}`.slice(
    0,
    2000,
  );

const edgeCases: Array<{
  name: string;
  template: 'application' | 'interview';
  input: NotificationInputs;
}> = [
  {
    name: 'long-content',
    template: 'application',
    input: {
      type: 'APPLICATION_STAGE_CHANGED',
      stageCode: 'REJECTED',
      rejectionReason: LONG_REASON,
      jobTitle: `${JOB} ${'Chuyên viên cao cấp '.repeat(8)}${LONG_RUN}`,
      companyName: `${COMPANY} ${'Quốc tế '.repeat(12)}${LONG_RUN}`,
      targetPath: APPLICATION_PATH,
    },
  },
  {
    name: 'missing-optional',
    template: 'interview',
    input: { type: 'INTERVIEW_RESCHEDULED', targetPath: INTERVIEW_PATH },
  },
];

function build(): EmailFixture[] {
  const fixtures: EmailFixture[] = [];
  for (const locale of LOCALES) {
    fixtures.push({
      id: `verification-${locale}`,
      locale,
      template: 'verification',
      edge: false,
      input: {
        locale,
        baseUrl: FIXTURE_BASE_URL,
        verificationUrl: `${FIXTURE_BASE_URL}/verify-email?token=preview-token`,
        expiresInHours: 24,
      },
    });
    fixtures.push({
      id: `password-reset-${locale}`,
      locale,
      template: 'password-reset',
      edge: false,
      input: {
        locale,
        baseUrl: FIXTURE_BASE_URL,
        resetUrl: `${FIXTURE_BASE_URL}/reset-password?token=preview-token`,
        expiresInMinutes: 60,
      },
    });
    for (const c of notificationCases) {
      fixtures.push({
        id: `${c.name}-${locale}`,
        locale,
        template: c.template,
        edge: false,
        input: { ...c.input, locale, baseUrl: FIXTURE_BASE_URL },
      });
    }
    for (const c of edgeCases) {
      fixtures.push({
        id: `${c.name}-${locale}`,
        locale,
        template: c.template,
        edge: true,
        input: { ...c.input, locale, baseUrl: FIXTURE_BASE_URL },
      });
    }
  }
  return fixtures;
}

export const emailFixtures: readonly EmailFixture[] = build();

export function findFixture(id: string): EmailFixture {
  const fixture = emailFixtures.find((f) => f.id === id);
  if (!fixture) {
    throw new Error(
      `Unknown email fixture "${id}". Valid ids: ${emailFixtures.map((f) => f.id).join(', ')}`,
    );
  }
  return fixture;
}

export function renderFixture(fixture: EmailFixture): Promise<RenderedEmail> {
  if (fixture.template === 'verification')
    return renderVerificationEmail(fixture.input);
  if (fixture.template === 'password-reset')
    return renderPasswordResetEmail(fixture.input);
  return renderNotificationEmail(fixture.input);
}

export function buildFixture(fixture: EmailFixture): BuiltEmail {
  if (fixture.template === 'verification')
    return buildVerificationEmail(fixture.input);
  if (fixture.template === 'password-reset')
    return buildPasswordResetEmail(fixture.input);
  return buildNotificationEmail(fixture.input);
}
