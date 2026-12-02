import {
  CanActivate,
  ExecutionContext,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { Request } from 'express';

/** Largest single uploaded file accepted by any multipart route. */
export const MULTIPART_MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Allowance for multipart framing, boundaries and the permitted small fields. */
export const MULTIPART_FRAMING_ALLOWANCE_BYTES = 64 * 1024;
export const MULTIPART_MAX_BODY_BYTES =
  MULTIPART_MAX_FILE_BYTES + MULTIPART_FRAMING_ALLOWANCE_BYTES;

export const MULTIPART_FIELD_SIZE_BYTES = 1024;
export const MULTIPART_FIELD_NAME_BYTES = 64;

export interface MultipartLimitOptions {
  /** Number of non-file text fields the route accepts. */
  fields: number;
}

/**
 * Multer/Busboy limits for a route accepting exactly one `file` part plus
 * `fields` small text fields. Busboy emits `partsLimit` as soon as the count
 * is reached, so the part ceiling is one above the legitimate part count.
 */
export function createMultipartLimits({ fields }: MultipartLimitOptions) {
  return {
    files: 1,
    fields,
    parts: fields + 2,
    fileSize: MULTIPART_MAX_FILE_BYTES,
    fieldSize: MULTIPART_FIELD_SIZE_BYTES,
    fieldNameSize: MULTIPART_FIELD_NAME_BYTES,
  };
}

/**
 * Rejects a declared request body larger than the multipart ceiling before
 * Multer reads it. Content-Length is not an absolute bound (chunked bodies
 * carry none); streamed bodies remain capped by the Multer limits above and
 * ingress must enforce the wire-byte ceiling.
 */
@Injectable()
export class MultipartBodySizeGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers?.['content-length'];
    if (typeof header === 'string' && header.trim() !== '') {
      const declared = Number(header);
      if (!Number.isFinite(declared) || declared > MULTIPART_MAX_BODY_BYTES) {
        throw new PayloadTooLargeException('Request body is too large');
      }
    }
    return true;
  }
}
