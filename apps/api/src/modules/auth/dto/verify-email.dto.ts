import { IsString, MaxLength, MinLength } from 'class-validator';

export class VerifyEmailDto {
  @IsString()
  @MinLength(32)
  @MaxLength(512)
  token!: string;

  /** The first password; deliberately not trimmed or otherwise normalized. */
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password!: string;
}
