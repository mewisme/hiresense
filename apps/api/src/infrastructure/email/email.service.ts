import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text?: string;
  idempotencyKey?: string;
}

export type EmailDeliveryErrorCode =
  | 'EMAIL_NOT_CONFIGURED'
  | 'EMAIL_RATE_LIMITED'
  | 'EMAIL_PROVIDER_TRANSIENT'
  | 'EMAIL_PROVIDER_PERMANENT'
  | 'EMAIL_RESPONSE_INVALID';

export class EmailDeliveryError extends ServiceUnavailableException {
  constructor(
    public readonly code: EmailDeliveryErrorCode,
    message: string,
    public readonly retryable: boolean,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

@Injectable()
export class EmailService {
  private readonly resend: Resend | null;
  private readonly from: string;

  constructor(configService: ConfigService) {
    const apiKey = configService.get<string>('email.resendApiKey')?.trim();
    this.resend = apiKey ? new Resend(apiKey) : null;
    this.from = configService.getOrThrow<string>('email.from');
  }

  async send(input: SendEmailInput): Promise<{ providerMessageId: string }> {
    if (!this.resend) {
      throw new EmailDeliveryError(
        'EMAIL_NOT_CONFIGURED',
        'Email delivery is not configured',
        false,
      );
    }

    let response: {
      data: { id: string } | null;
      error: {
        message?: string;
        name?: string;
        statusCode?: number | null;
      } | null;
    };
    try {
      response = await this.resend.emails.send(
        {
          from: this.from,
          to: input.to,
          subject: input.subject,
          html: input.html,
          text: input.text,
        },
        input.idempotencyKey
          ? { idempotencyKey: input.idempotencyKey }
          : undefined,
      );
    } catch (networkError: unknown) {
      throw new EmailDeliveryError(
        'EMAIL_PROVIDER_TRANSIENT',
        'Email provider transient network error',
        true,
      );
    }

    const { data, error } = response;
    if (error) {
      const statusCode =
        error &&
        typeof error === 'object' &&
        'statusCode' in error &&
        typeof error.statusCode === 'number'
          ? error.statusCode
          : undefined;
      if (statusCode === 429) {
        throw new EmailDeliveryError(
          'EMAIL_RATE_LIMITED',
          'Email provider rate limit reached',
          true,
          60_000,
        );
      }
      if (statusCode && statusCode >= 500) {
        throw new EmailDeliveryError(
          'EMAIL_PROVIDER_TRANSIENT',
          'Email provider internal error',
          true,
        );
      }
      throw new EmailDeliveryError(
        'EMAIL_PROVIDER_PERMANENT',
        'Email provider rejected request',
        false,
      );
    }

    if (!data?.id) {
      throw new EmailDeliveryError(
        'EMAIL_RESPONSE_INVALID',
        'Email provider response missing message identifier',
        true,
      );
    }

    return { providerMessageId: data.id };
  }
}
