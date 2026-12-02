import { IsString, MaxLength, MinLength } from 'class-validator';

export class ResetPasswordDto {
  @IsString()
  @MinLength(32)
  @MaxLength(512)
  token!: string;

  /** The new password; deliberately not trimmed or otherwise normalized. */
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password!: string;
}
