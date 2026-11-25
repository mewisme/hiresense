import { IsString, Matches } from 'class-validator';

export class VerificationCapabilityDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{32,64}$/)
  capability!: string;
}
