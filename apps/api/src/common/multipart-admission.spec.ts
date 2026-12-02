import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from '@jest/globals';
import {
  Controller,
  ExecutionContext,
  INestApplication,
  PayloadTooLargeException,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  createMultipartLimits,
  MULTIPART_MAX_BODY_BYTES,
  MultipartBodySizeGuard,
} from './multipart-admission';

function contextWithLength(length: string | undefined): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: length === undefined ? {} : { 'content-length': length },
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('MultipartBodySizeGuard', () => {
  const guard = new MultipartBodySizeGuard();

  it('admits a declared body at the 10 MiB + 64 KiB ceiling', () => {
    expect(MULTIPART_MAX_BODY_BYTES).toBe(10 * 1024 * 1024 + 64 * 1024);
    expect(
      guard.canActivate(contextWithLength(String(MULTIPART_MAX_BODY_BYTES))),
    ).toBe(true);
  });

  it('admits chunked requests without a declared length', () => {
    expect(guard.canActivate(contextWithLength(undefined))).toBe(true);
  });

  it('rejects one byte over the ceiling and malformed lengths with 413', () => {
    for (const length of [String(MULTIPART_MAX_BODY_BYTES + 1), 'abc']) {
      expect(() => guard.canActivate(contextWithLength(length))).toThrow(
        PayloadTooLargeException,
      );
    }
  });
});

describe('createMultipartLimits', () => {
  it('derives parts one above the legitimate count', () => {
    expect(createMultipartLimits({ fields: 1 })).toMatchObject({
      files: 1,
      fields: 1,
      parts: 3,
      fileSize: 10 * 1024 * 1024,
      fieldSize: 1024,
      fieldNameSize: 64,
    });
    expect(createMultipartLimits({ fields: 0 })).toMatchObject({
      files: 1,
      fields: 0,
      parts: 2,
    });
  });
});

describe('multipart limits through FileInterceptor', () => {
  let reached = 0;

  @Controller('one-field')
  class OneFieldController {
    @Post()
    @UseGuards(MultipartBodySizeGuard)
    @UseInterceptors(
      FileInterceptor('file', { limits: createMultipartLimits({ fields: 1 }) }),
    )
    upload(@UploadedFile() file?: Express.Multer.File) {
      reached += 1;
      return { size: file?.size ?? 0 };
    }
  }

  @Controller('no-field')
  class NoFieldController {
    @Post()
    @UseGuards(MultipartBodySizeGuard)
    @UseInterceptors(
      FileInterceptor('file', { limits: createMultipartLimits({ fields: 0 }) }),
    )
    upload(@UploadedFile() file?: Express.Multer.File) {
      reached += 1;
      return { size: file?.size ?? 0 };
    }
  }

  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [OneFieldController, NoFieldController],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    reached = 0;
  });

  const file = (size = 1024) => Buffer.alloc(size, 1);

  it('accepts the declared file and field', async () => {
    const response = await request(app.getHttpServer())
      .post('/one-field')
      .field('name', 'cv')
      .attach('file', file(), 'cv.pdf');
    expect(response.status).toBe(201);
    expect(reached).toBe(1);
  });

  it('accepts a file-only request on a zero-field route', async () => {
    const response = await request(app.getHttpServer())
      .post('/no-field')
      .attach('file', file(), 'a.png');
    expect(response.status).toBe(201);
  });

  it('rejects one surplus field before the handler runs', async () => {
    const response = await request(app.getHttpServer())
      .post('/one-field')
      .field('name', 'cv')
      .field('extra', 'x')
      .attach('file', file(), 'cv.pdf');
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(reached).toBe(0);
  });

  it('rejects any field on a zero-field route', async () => {
    const response = await request(app.getHttpServer())
      .post('/no-field')
      .field('extra', 'x')
      .attach('file', file(), 'a.png');
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(reached).toBe(0);
  });

  it('rejects oversized field values and a second file', async () => {
    const bigField = await request(app.getHttpServer())
      .post('/one-field')
      .field('name', 'x'.repeat(2048))
      .attach('file', file(16), 'cv.pdf');
    expect(bigField.status).toBeGreaterThanOrEqual(400);

    const twoFiles = await request(app.getHttpServer())
      .post('/one-field')
      .attach('file', file(16), 'a.pdf')
      .attach('other', file(16), 'b.pdf');
    expect(twoFiles.status).toBeGreaterThanOrEqual(400);
    expect(reached).toBe(0);
  });

  it('rejects a declared body over the ceiling before the handler', async () => {
    const response = await request(app.getHttpServer())
      .post('/one-field')
      .set('content-type', 'multipart/form-data; boundary=x')
      .set('content-length', String(MULTIPART_MAX_BODY_BYTES + 1))
      .send('--x--');
    expect([413, 400]).toContain(response.status);
    expect(reached).toBe(0);
  });
});
