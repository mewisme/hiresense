import { IsString, MaxLength, MinLength } from 'class-validator';

export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword!: string;

  /** Same rules as the verify-email password; never trimmed or normalized. */
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  newPassword!: string;
}
