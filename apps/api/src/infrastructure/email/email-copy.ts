import type { NotificationLocale } from '@hiresense/types';
import type { Tone } from './theme/email-theme';

export type EmailLocale = NotificationLocale;

export type ApplicationVariant =
  'submitted' | 'withdrawn' | 'offer' | 'hired' | 'rejected';
export type InterviewVariant = 'scheduled' | 'rescheduled' | 'cancelled';

interface SubjectParts {
  base: string;
  joiner: string;
}

interface VariantCopy {
  subject: SubjectParts;
  heading: string;
  intro: string;
  status: string;
  tone: Tone;
}

export interface EmailCopy {
  layout: {
    homeLabel: string;
    verificationFooter: string;
    accountFooter: string;
    candidateFooter: string;
    adminFooter: string;
    preferences: string;
  };
  verification: {
    subject: string;
    preview: string;
    heading: string;
    intro: string;
    cta: string;
    expiry: (hours: number) => string;
    fallbackLead: string;
    security: string;
  };
  passwordReset: {
    subject: string;
    preview: string;
    heading: string;
    intro: string;
    cta: string;
    expiry: (minutes: number) => string;
    fallbackLead: string;
    security: string;
  };
  application: Record<ApplicationVariant, VariantCopy> & {
    cta: string;
    positionFallback: string;
    feedbackTitle: string;
  };
  interview: Record<InterviewVariant, VariantCopy> & {
    cta: string;
    positionFallback: string;
    scheduleTitle: string;
    timezoneLabel: string;
  };
  processingFailed: {
    subject: (code: string) => string;
    preview: string;
    heading: string;
    intro: string;
    codeTitle: string;
    cta: string;
    badge: string;
  };
}

const vi: EmailCopy = {
  layout: {
    homeLabel: 'HireSense',
    verificationFooter:
      'Bạn nhận email này vì địa chỉ này được dùng để đăng ký tài khoản HireSense.',
    accountFooter:
      'Bạn nhận email này vì có yêu cầu đặt lại mật khẩu cho tài khoản HireSense gắn với địa chỉ này.',
    candidateFooter: 'Thông báo tự động từ hệ thống tuyển dụng HireSense.',
    adminFooter:
      'Cảnh báo tự động gửi tới quản trị viên của hệ thống tuyển dụng HireSense.',
    preferences: 'Tùy chọn thông báo',
  },
  verification: {
    subject: 'Xác minh email HireSense',
    preview: 'Xác minh email và đặt mật khẩu để kích hoạt tài khoản HireSense.',
    heading: 'Xác minh email và đặt mật khẩu',
    intro:
      'Mở liên kết bên dưới để xác minh địa chỉ email và đặt mật khẩu cho tài khoản HireSense của bạn. Tài khoản chỉ được kích hoạt sau bước đặt mật khẩu.',
    cta: 'Xác minh và đặt mật khẩu',
    expiry: (hours) => `Liên kết có hiệu lực trong ${hours} giờ.`,
    fallbackLead:
      'Nếu nút không hoạt động, hãy sao chép liên kết này vào trình duyệt:',
    security:
      'Nếu bạn không tạo tài khoản HireSense, bạn có thể bỏ qua email này.',
  },
  passwordReset: {
    subject: 'Đặt lại mật khẩu HireSense',
    preview: 'Mở liên kết để chọn mật khẩu mới cho tài khoản HireSense.',
    heading: 'Đặt lại mật khẩu',
    intro:
      'Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản HireSense của bạn. Mở liên kết bên dưới để chọn mật khẩu mới. Sau khi đổi, mọi phiên đăng nhập hiện tại sẽ bị đăng xuất.',
    cta: 'Đặt mật khẩu mới',
    expiry: (minutes) =>
      `Liên kết có hiệu lực trong ${minutes} phút và chỉ dùng được một lần.`,
    fallbackLead:
      'Nếu nút không hoạt động, hãy sao chép liên kết này vào trình duyệt:',
    security:
      'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này; mật khẩu hiện tại vẫn giữ nguyên.',
  },
  application: {
    cta: 'Xem đơn ứng tuyển',
    positionFallback: 'vị trí ứng tuyển',
    feedbackTitle: 'Lý do từ nhà tuyển dụng',
    submitted: {
      subject: { base: 'Xác nhận ứng tuyển thành công', joiner: ' vị trí ' },
      heading: 'Đơn ứng tuyển của bạn đã được ghi nhận',
      intro: 'Bạn đã ứng tuyển thành công vị trí dưới đây.',
      status: 'Đã nộp',
      tone: 'neutral',
    },
    withdrawn: {
      subject: { base: 'Xác nhận rút đơn ứng tuyển', joiner: ' vị trí ' },
      heading: 'Đã rút đơn ứng tuyển',
      intro: 'Bạn đã rút đơn ứng tuyển cho vị trí dưới đây.',
      status: 'Đã rút',
      tone: 'neutral',
    },
    offer: {
      subject: { base: 'Cập nhật trạng thái ứng tuyển', joiner: ': ' },
      heading: 'Cập nhật trạng thái tuyển dụng',
      intro: 'Hồ sơ ứng tuyển của bạn đã chuyển sang giai đoạn Đề nghị.',
      status: 'Đề nghị',
      tone: 'info',
    },
    hired: {
      subject: { base: 'Cập nhật trạng thái ứng tuyển', joiner: ': ' },
      heading: 'Cập nhật trạng thái tuyển dụng',
      intro: 'Hồ sơ ứng tuyển của bạn đã chuyển sang giai đoạn Đã tuyển.',
      status: 'Đã tuyển',
      tone: 'success',
    },
    rejected: {
      subject: { base: 'Kết quả ứng tuyển', joiner: ' vị trí ' },
      heading: 'Hồ sơ ứng tuyển chưa được chọn',
      intro: 'Rất tiếc, hồ sơ ứng tuyển của bạn chưa phù hợp ở thời điểm này.',
      status: 'Từ chối',
      tone: 'neutral',
    },
  },
  interview: {
    cta: 'Xem lịch phỏng vấn',
    positionFallback: 'vị trí ứng tuyển',
    scheduleTitle: 'Thời gian phỏng vấn',
    timezoneLabel: 'Múi giờ',
    scheduled: {
      subject: { base: 'Lịch phỏng vấn mới', joiner: ' vị trí ' },
      heading: 'Bạn có lịch phỏng vấn mới',
      intro:
        'Nhà tuyển dụng đã xếp lịch phỏng vấn. Vui lòng kiểm tra và xác nhận lịch.',
      status: 'Đã lên lịch',
      tone: 'info',
    },
    rescheduled: {
      subject: { base: 'Thay đổi thời gian phỏng vấn', joiner: ': ' },
      heading: 'Thời gian phỏng vấn đã được cập nhật',
      intro: 'Lịch phỏng vấn đã được đổi. Vui lòng xác nhận lại thời gian mới.',
      status: 'Đã đổi lịch',
      tone: 'warning',
    },
    cancelled: {
      subject: { base: 'Lịch phỏng vấn đã hủy', joiner: ': ' },
      heading: 'Lịch phỏng vấn đã được hủy',
      intro: 'Lịch phỏng vấn dưới đây đã được hủy.',
      status: 'Đã hủy',
      tone: 'neutral',
    },
  },
  processingFailed: {
    subject: (code) => `[Cảnh báo hệ thống] Sự cố xử lý: ${code}`,
    preview: 'Hệ thống ghi nhận một sự cố xử lý cần kiểm tra.',
    heading: 'Cảnh báo vận hành hệ thống',
    intro:
      'Hệ thống ghi nhận sự cố xử lý. Vui lòng kiểm tra màn hình giám sát vận hành.',
    codeTitle: 'Mã lỗi',
    cta: 'Xem màn hình vận hành',
    badge: 'Sự cố xử lý',
  },
};

const en: EmailCopy = {
  layout: {
    homeLabel: 'HireSense',
    verificationFooter:
      'You received this email because this address was used to create a HireSense account.',
    accountFooter:
      'You received this email because a password reset was requested for the HireSense account tied to this address.',
    candidateFooter:
      'Automated notification from HireSense recruitment platform.',
    adminFooter:
      'Automated alert sent to administrators of the HireSense recruitment platform.',
    preferences: 'Notification preferences',
  },
  verification: {
    subject: 'Verify your HireSense email',
    preview:
      'Verify your email and set a password to activate your HireSense account.',
    heading: 'Verify your email and set a password',
    intro:
      'Open the link below to verify your email address and choose a password for your HireSense account. The account is only activated after you set the password.',
    cta: 'Verify and set password',
    expiry: (hours) =>
      `This link is valid for ${hours} ${hours === 1 ? 'hour' : 'hours'}.`,
    fallbackLead:
      'If the button does not work, copy this link into your browser:',
    security:
      'If you did not create a HireSense account, you can ignore this email.',
  },
  passwordReset: {
    subject: 'Reset your HireSense password',
    preview:
      'Open the link to choose a new password for your HireSense account.',
    heading: 'Reset your password',
    intro:
      'We received a request to reset the password of your HireSense account. Open the link below to choose a new password. Once changed, all current sign-ins are signed out.',
    cta: 'Set a new password',
    expiry: (minutes) =>
      `This link is valid for ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} and can be used once.`,
    fallbackLead:
      'If the button does not work, copy this link into your browser:',
    security:
      'If you did not request a password reset, ignore this email; your current password stays unchanged.',
  },
  application: {
    cta: 'View application',
    positionFallback: 'the position',
    feedbackTitle: 'Feedback from the recruiter',
    submitted: {
      subject: { base: 'Application received', joiner: ' for ' },
      heading: 'Your application was received',
      intro: 'You applied for the position below.',
      status: 'Submitted',
      tone: 'neutral',
    },
    withdrawn: {
      subject: { base: 'Application withdrawn', joiner: ' for ' },
      heading: 'Application withdrawn',
      intro: 'You withdrew your application for the position below.',
      status: 'Withdrawn',
      tone: 'neutral',
    },
    offer: {
      subject: { base: 'Application update', joiner: ': ' },
      heading: 'Recruitment status updated',
      intro: 'Your application has moved to the Offer stage.',
      status: 'Offer',
      tone: 'info',
    },
    hired: {
      subject: { base: 'Application update', joiner: ': ' },
      heading: 'Recruitment status updated',
      intro: 'Your application has moved to the Hired stage.',
      status: 'Hired',
      tone: 'success',
    },
    rejected: {
      subject: { base: 'Application outcome', joiner: ' for ' },
      heading: 'Your application was not selected',
      intro: 'Unfortunately, your application was not selected at this time.',
      status: 'Rejected',
      tone: 'neutral',
    },
  },
  interview: {
    cta: 'View interview',
    positionFallback: 'the position',
    scheduleTitle: 'Interview time',
    timezoneLabel: 'Time zone',
    scheduled: {
      subject: { base: 'Interview scheduled', joiner: ' for ' },
      heading: 'New interview scheduled',
      intro:
        'An interview was scheduled. Please review and confirm your availability.',
      status: 'Scheduled',
      tone: 'info',
    },
    rescheduled: {
      subject: { base: 'Interview rescheduled', joiner: ': ' },
      heading: 'Interview rescheduled',
      intro: 'The interview has a new time. Please reconfirm your schedule.',
      status: 'Rescheduled',
      tone: 'warning',
    },
    cancelled: {
      subject: { base: 'Interview cancelled', joiner: ': ' },
      heading: 'Interview cancelled',
      intro: 'The interview below has been cancelled.',
      status: 'Cancelled',
      tone: 'neutral',
    },
  },
  processingFailed: {
    subject: (code) => `[System Alert] Processing failure: ${code}`,
    preview: 'The system recorded a processing failure that needs review.',
    heading: 'Operational system alert',
    intro:
      'An operational processing failure occurred. Check the operations dashboard.',
    codeTitle: 'Error code',
    cta: 'View operations',
    badge: 'Processing failure',
  },
};

export const emailCopy: Record<EmailLocale, EmailCopy> = { vi, en };

/** Subject line: base text, plus the job title only when there is one. */
export function subjectWithJob(parts: SubjectParts, jobTitle?: string): string {
  return jobTitle ? `${parts.base}${parts.joiner}${jobTitle}` : parts.base;
}
