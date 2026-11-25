import { Type } from 'class-transformer';
import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class PushSubscriptionKeysDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{87,88}$/, {
    message: 'p256dh must be a valid 65-byte base64url string',
  })
  p256dh!: string;

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{21,24}$/, {
    message: 'auth must be a valid 16-byte base64url string',
  })
  auth!: string;
}

export class PushSubscriptionDataDto {
  @IsString()
  @MaxLength(2048)
  endpoint!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  expirationTime?: number | null;

  @IsObject()
  @ValidateNested()
  @Type(() => PushSubscriptionKeysDto)
  keys!: PushSubscriptionKeysDto;
}

export class CreatePushSubscriptionDto {
  @IsString()
  @MaxLength(255)
  origin!: string;

  @IsObject()
  @ValidateNested()
  @Type(() => PushSubscriptionDataDto)
  subscription!: PushSubscriptionDataDto;
}

export class CurrentPushSubscriptionQueryDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/, {
    message: 'endpointHash must be a 64-character lowercase hex string',
  })
  endpointHash!: string;
}
