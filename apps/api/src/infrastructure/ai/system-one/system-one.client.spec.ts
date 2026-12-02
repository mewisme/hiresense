import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import type { AiSystemOneConfig } from '../../../config/ai.config';
import { SystemOneClient } from './system-one.client';

const SETTINGS: AiSystemOneConfig = {
  enabled: true,
  baseUrl: 'https://api.typesafe.example/v1',
  key: 'secret-key',
  model: 'jev-1.14.0',
  timeoutMs: 5_000,
  concurrency: 2,
  requirementUnsupportedConfidence: 0.8,
  skillRejectProbability: 0.15,
};

function client(settings: Partial<AiSystemOneConfig> = {}) {
  return new SystemOneClient({
    getOrThrow: () => ({ ...SETTINGS, ...settings }),
  } as unknown as ConfigService);
}

const QUESTIONS = {
  claim: { type: 'noul' as const, instructions: 'Is it?' },
  kind: {
    type: 'choice' as const,
    instructions: 'Which?',
    criteria: { a: 'A', b: 'B' },
  },
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const OK = {
  model: 'jev-1.14.0',
  answers: {
    claim: { type: 'noul', noul: 0.97 },
    kind: {
      type: 'choice',
      choice: 'b',
      probabilities: { a: 0.1, b: 0.9 },
      confidence: 0.88,
    },
  },
};

afterEach(() => jest.restoreAllMocks());

describe('SystemOneClient', () => {
  it('posts the state and questions with the bearer key and parses typed answers', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(reply(200, OK));
    const result = await client().ask({ excerpt: 'text' }, QUESTIONS);
    expect(result).toEqual({
      model: 'jev-1.14.0',
      answers: {
        claim: { type: 'noul', noul: 0.97 },
        kind: { type: 'choice', choice: 'b', confidence: 0.88 },
      },
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('https://api.typesafe.example/v1/systemone');
    expect((init!.headers as Record<string, string>).authorization).toBe(
      'Bearer secret-key',
    );
    expect(JSON.parse(String(init!.body))).toEqual({
      model: 'jev-1.14.0',
      state: { excerpt: 'text' },
      questions: QUESTIONS,
    });
  });

  it('rejects an answer that is missing, mistyped or outside the offered options', async () => {
    for (const bad of [
      { ...OK, answers: { claim: OK.answers.claim } },
      { ...OK, answers: { ...OK.answers, claim: { type: 'noul', noul: 1.5 } } },
      {
        ...OK,
        answers: {
          ...OK.answers,
          kind: { type: 'choice', choice: 'zzz', confidence: 0.9 },
        },
      },
    ]) {
      jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(reply(200, bad));
      await expect(client().ask({}, QUESTIONS)).rejects.toMatchObject({
        code: 'AI_INVALID_RESPONSE',
      });
    }
  });

  it('retries a rate limit and then succeeds', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(reply(429, { error: 'slow down' }))
      .mockResolvedValueOnce(reply(200, OK));
    const result = await client().ask({}, QUESTIONS);
    expect(result.answers.claim).toEqual({ type: 'noul', noul: 0.97 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after bounded retries on persistent overload', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => reply(529, { error: 'overloaded' }));
    await expect(client().ask({}, QUESTIONS)).rejects.toMatchObject({
      code: 'AI_UNAVAILABLE',
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('never retries a rejected key and never leaks the vendor body', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(reply(401, { error: 'bad key secret-key' }));
    const error = await client()
      .ask({}, QUESTIONS)
      .catch((caught: unknown) => caught as Error & { code: string });
    expect(error).toMatchObject({ code: 'SYSTEMONE_CONFIG_INVALID' });
    expect(error.message).not.toContain('secret-key');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses to call out when disabled or incomplete', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    for (const settings of [{ enabled: false }, { key: undefined }]) {
      await expect(client(settings).ask({}, QUESTIONS)).rejects.toMatchObject({
        code: 'SYSTEMONE_CONFIG_INVALID',
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
