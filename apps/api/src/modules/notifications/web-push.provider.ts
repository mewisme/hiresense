import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import webpush, {
  type PushSubscription as WebPushSubscriptionInfo,
} from 'web-push';
import type { NotificationPushPayload } from '@hiresense/types';
import { resolveNotificationsConfig } from '../../config/notifications.config';
import { checkPushEndpoint } from './push-endpoint.util';

export type PushDeliveryErrorCode =
  | 'PUSH_NOT_CONFIGURED'
  | 'PUSH_SUBSCRIPTION_EXPIRED'
  | 'PUSH_SUBSCRIPTION_INVALID'
  | 'PUSH_RATE_LIMITED'
  | 'PUSH_PROVIDER_TRANSIENT'
  | 'PUSH_PROVIDER_PERMANENT'
  | 'PUSH_PAYLOAD_TOO_LARGE'
  | 'PUSH_DESTINATION_INVALID';

export class PushDeliveryError extends Error {
  constructor(
    public readonly code: PushDeliveryErrorCode,
    message: string,
    public readonly retryable: boolean,
    public readonly statusCode?: number,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'PushDeliveryError';
  }
}

export interface WebPushSendSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

@Injectable()
export class WebPushProvider {
  async send(
    subscription: WebPushSendSubscription,
    payload: NotificationPushPayload,
    deliveryKey: string,
  ): Promise<{ providerMessageId?: string }> {
    const config = resolveNotificationsConfig();
    if (!config.push.enabled) {
      throw new PushDeliveryError(
        'PUSH_NOT_CONFIGURED',
        'Web Push delivery is not configured',
        false,
      );
    }
    // Stored rows (including legacy ones) are re-validated before any I/O.
    const destination = checkPushEndpoint(subscription.endpoint);
    if (!destination.valid) {
      throw new PushDeliveryError(
        'PUSH_DESTINATION_INVALID',
        `Push destination rejected (${destination.reason})`,
        false,
      );
    }

    const payloadString = JSON.stringify(payload);
    if (Buffer.byteLength(payloadString, 'utf8') > 3072) {
      throw new PushDeliveryError(
        'PUSH_PAYLOAD_TOO_LARGE',
        'Push payload exceeds 3KiB boundary',
        false,
      );
    }

    const subInfo: WebPushSubscriptionInfo = {
      endpoint: destination.endpoint,
      keys: {
        p256dh: subscription.p256dh,
        auth: subscription.auth,
      },
    };

    const topic = createHash('sha256')
      .update(deliveryKey)
      .digest('base64url')
      .slice(0, 32);

    try {
      const response = await webpush.sendNotification(subInfo, payloadString, {
        vapidDetails: {
          subject: config.push.vapidSubject,
          publicKey: config.push.vapidPublicKey,
          privateKey: config.push.vapidPrivateKey,
        },
        TTL: 1800,
        timeout: 10000,
        urgency: 'normal',
        topic,
      });

      const headers = response.headers;
      const location =
        headers &&
        typeof headers === 'object' &&
        'location' in headers &&
        typeof headers.location === 'string'
          ? headers.location
          : undefined;
      const fcmId =
        headers &&
        typeof headers === 'object' &&
        'x-fcm-message-id' in headers &&
        typeof headers['x-fcm-message-id'] === 'string'
          ? headers['x-fcm-message-id']
          : undefined;
      const messageId = location ?? fcmId;
      return { providerMessageId: messageId };
    } catch (error: unknown) {
      const err = error && typeof error === 'object' ? error : {};
      const statusCode =
        'statusCode' in err && typeof err.statusCode === 'number'
          ? err.statusCode
          : undefined;
      const headers =
        'headers' in err && err.headers && typeof err.headers === 'object'
          ? err.headers
          : undefined;
      const message =
        'message' in err && typeof err.message === 'string'
          ? err.message
          : undefined;

      if (statusCode === 404 || statusCode === 410) {
        throw new PushDeliveryError(
          'PUSH_SUBSCRIPTION_EXPIRED',
          'Push subscription has expired or was unsubscribed',
          false,
          statusCode,
        );
      }

      if (statusCode === 429) {
        const retryAfterHeader =
          headers &&
          'retry-after' in headers &&
          typeof headers['retry-after'] === 'string'
            ? headers['retry-after']
            : undefined;
        let retryAfterMs = 60_000;
        if (retryAfterHeader && /^\d+$/.test(retryAfterHeader)) {
          retryAfterMs = Math.min(Number(retryAfterHeader) * 1000, 15 * 60_000);
        }
        throw new PushDeliveryError(
          'PUSH_RATE_LIMITED',
          'Push provider rate limited request',
          true,
          statusCode,
          retryAfterMs,
        );
      }

      if (statusCode && statusCode >= 500) {
        throw new PushDeliveryError(
          'PUSH_PROVIDER_TRANSIENT',
          'Push provider internal error',
          true,
          statusCode,
        );
      }

      if (statusCode && statusCode >= 400 && statusCode < 500) {
        throw new PushDeliveryError(
          'PUSH_SUBSCRIPTION_INVALID',
          'Push provider rejected subscription',
          false,
          statusCode,
        );
      }

      throw new PushDeliveryError(
        'PUSH_PROVIDER_TRANSIENT',
        message ?? 'Push delivery transient network error',
        true,
      );
    }
  }
}
