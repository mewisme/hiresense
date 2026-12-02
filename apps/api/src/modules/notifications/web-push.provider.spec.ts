import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import webpush from 'web-push';
import { PushDeliveryError, WebPushProvider } from './web-push.provider';

jest.mock('web-push', () => ({
  __esModule: true,
  default: { sendNotification: jest.fn() },
}));

jest.mock('../../config/notifications.config', () => ({
  resolveNotificationsConfig: () => ({
    push: {
      enabled: true,
      vapidPublicKey: 'pub',
      vapidPrivateKey: 'priv',
      vapidSubject: 'mailto:ops@example.test',
    },
  }),
}));

const payload = {
  bindingId: 'b',
  workspace: 'candidate',
  kind: 'SINGLE',
  title: 'HireSense',
  body: 'x',
  targetPath: '/',
  tag: 't',
  expiresAt: '2030-01-01T00:00:00.000Z',
} as never;

describe('WebPushProvider destination policy', () => {
  const sendNotification = jest.mocked(webpush.sendNotification);

  beforeEach(() => {
    sendNotification.mockReset();
    sendNotification.mockResolvedValue({
      statusCode: 201,
      headers: {},
      body: '',
    });
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/1',
    'https://evil.example.com/push/1',
    'https://fcm.googleapis.com:8443/fcm/send/1',
    'https://user:pw@fcm.googleapis.com/fcm/send/1',
    'https://fcm.googleapis.com/fcm/send/1#frag',
    'https://127.0.0.1/push',
    'not a url',
  ])('permanently rejects %s without any network call', async (endpoint) => {
    const provider = new WebPushProvider();
    const error = await provider
      .send({ endpoint, p256dh: 'p', auth: 'a' }, payload, 'key')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PushDeliveryError);
    expect((error as PushDeliveryError).code).toBe('PUSH_DESTINATION_INVALID');
    expect((error as PushDeliveryError).retryable).toBe(false);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('sends allow-listed destinations using the canonical URL', async () => {
    const provider = new WebPushProvider();
    await provider.send(
      {
        endpoint: 'https://FCM.googleapis.com:443/fcm/send/1',
        p256dh: 'p',
        auth: 'a',
      },
      payload,
      'key',
    );

    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification.mock.calls[0]![0].endpoint).toBe(
      'https://fcm.googleapis.com/fcm/send/1',
    );
  });
});
