import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
import { isPublicId } from '../validation/is-public-id.validator';

@Injectable()
export class ParsePublicIdPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (!isPublicId(value))
      throw new BadRequestException(
        'Validation failed (public ID is expected)',
      );
    return value;
  }
}
