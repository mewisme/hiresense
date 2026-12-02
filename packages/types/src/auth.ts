export type AppWorkspace = 'candidate' | 'recruiter' | 'admin';

export interface ForgotPasswordRequest {
  email: string;
}

/** Always returned, whether or not the email belongs to an account. */
export interface ForgotPasswordResponse {
  sent: true;
}

export interface ResetPasswordRequest {
  token: string;
  /** 12-128 characters, never trimmed. */
  password: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  /** 12-128 characters, never trimmed. */
  newPassword: string;
}

export interface PasswordChangedResponse {
  ok: true;
}
