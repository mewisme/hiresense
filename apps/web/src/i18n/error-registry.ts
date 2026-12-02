// Minimal translator registry for non-component modules (api-client).
// Registered by I18nProvider so user-facing error fallbacks follow locale.
// Falls back to built-in English wording when no provider is mounted (SSR).

import type { AppMessages } from './messages';
import enMessages from './messages/en.json';

export type ErrorMessageKey = `errors.${keyof AppMessages['errors']}`;
type ErrorSuffix = keyof AppMessages['errors'];
type TranslatorFn = (key: ErrorMessageKey, values?: Record<string, string | number>) => string;

let translator: TranslatorFn | null = null;

const EN_ERRORS = enMessages.errors as Record<ErrorSuffix, string>;

const MESSAGE_TO_SUFFIX: Record<string, ErrorSuffix> = {
  'Invalid email or password': 'invalidCredentials',
  'Verify your email before signing in': 'emailUnverified',
  'Account is not active': 'accountInactive',
  'Email is already registered': 'emailRegistered',
  'Email verification token is invalid or expired': 'verificationInvalid',
  'Email verification token has already been used': 'verificationUsed',
  'email must be an email': 'emailInvalid',
  'email must be shorter than or equal to 320 characters': 'emailInvalid',
  'password must be longer than or equal to 12 characters': 'passwordLength',
  'password must be shorter than or equal to 128 characters': 'passwordLength',
  'password must be a string': 'passwordLength',
  'Avatar file is required': 'fileRequired',
  'Resume PDF file is required': 'fileRequired',
  'Avatar file is empty': 'fileEmpty',
  'Resume PDF file is empty': 'fileEmpty',
  'Avatar must be JPEG, PNG, or WebP': 'avatarType',
  'Avatar must not exceed 10 MB': 'fileTooLarge',
  'Resume PDF must not exceed 10 MB': 'fileTooLarge',
  'Resume file must have a .pdf extension': 'pdfInvalid',
  'Resume file must be a PDF': 'pdfInvalid',
  'Resume file does not contain a valid PDF header': 'pdfInvalid',
  'Stored file is no longer available in object storage. Re-upload the resume.': 'fileUnavailable',
  'Candidate profile not found': 'profileRequired',
  'Recruiter profile not found': 'profileRequired',
  'Candidate profile already exists': 'profileExists',
  'Recruiter profile already exists': 'profileExists',
  'Account is already a recruiter': 'alreadyRecruiter',
  'New owner must be an active recruiter': 'ownerRecruiterUnavailable',
  'Company ownership changed. Reload and try again.': 'companyOwnershipChanged',
  'User is already the company owner': 'companyOwnerUnchanged',
  'Company name cannot produce a valid slug': 'companyNameInvalid',
  'Company slug is already in use': 'companyAddressUsed',
  'companySizeMin must be less than or equal to companySizeMax': 'companySizeRange',
  'experienceMinMonths must be less than or equal to experienceMaxMonths': 'experienceRange',
  'experienceMaxMonths must be greater than or equal to experienceMinMonths': 'experienceRange',
  'salaryMax must be greater than or equal to salaryMin': 'salaryRange',
  'salaryCurrency is required when salaryMin is provided': 'currencyRequired',
  'salaryCurrency is required when salary range is provided': 'currencyRequired',
  'applicationDeadline must be a valid ISO date-time': 'deadlineInvalid',
  'applicationDeadline must be in the future before publishing': 'deadlinePast',
  'Job title is required before publishing': 'jobTitleRequired',
  'Job description is required before publishing': 'jobDescriptionRequired',
  'Duplicate skills are not allowed': 'duplicateSkills',
  'Duplicate job locations are not allowed': 'duplicateLocations',
  'One or more job skills do not exist or are inactive': 'skillsUnavailable',
  'Archived job cannot be edited': 'jobStateChanged',
  'Job draft could not be updated': 'jobStateChanged',
  'Only a published job can be paused': 'jobStateChanged',
  'Job could not be paused': 'jobStateChanged',
  'Only a published or paused job can be closed': 'jobStateChanged',
  'Job could not be closed': 'jobStateChanged',
  'Only a paused or closed job can be reopened': 'jobStateChanged',
  'Job has no published version to reopen': 'jobStateChanged',
  'Job could not be reopened': 'jobStateChanged',
  'Archived job cannot be published': 'jobStateChanged',
  'Suspended job cannot be published': 'jobStateChanged',
  'Closed job must be reopened before publishing': 'jobStateChanged',
  'Job has no draft version to publish': 'jobStateChanged',
  'Only the latest job version can be published': 'jobStateChanged',
  'Job version is no longer publishable': 'jobStateChanged',
  'Only a draft or closed job can be archived': 'jobStateChanged',
  'Job could not be archived': 'jobStateChanged',
  'Published or paused job must be closed before deletion': 'jobStateChanged',
  'Job could not be deleted': 'jobStateChanged',
  'Job is not available for applications': 'jobUnavailable',
  'You have already applied to this job': 'alreadyApplied',
  'Application has already been withdrawn': 'alreadyWithdrawn',
  'Application can no longer be withdrawn': 'withdrawUnavailable',
  'Job version does not belong to this job': 'stageInvalid',
  'jobVersionId is required when ranking by match score': 'stageInvalid',
  'Recruitment stage is invalid or inactive': 'stageInvalid',
  'Target recruitment stage is invalid or inactive': 'stageInvalid',
  'Unsupported current recruitment stage': 'stageNotAllowed',
  'Unsupported target recruitment stage': 'stageNotAllowed',
  'Application is already in a terminal stage': 'stageNotAllowed',
  'WITHDRAWN stage can only be set by the candidate': 'stageNotAllowed',
  'Application is already in the requested stage': 'sameStage',
  'Interview cannot be scheduled for a closed application': 'interviewClosed',
  'Interview cannot be rescheduled for a closed application': 'interviewClosed',
  'Interviewer already has an overlapping interview': 'interviewOverlap',
  'Cancelled interview cannot be rescheduled': 'interviewCancelled',
  'Interview is already cancelled': 'interviewCancelled',
  'Invalid interview date format': 'interviewDateInvalid',
  'Interview end time must be after start time': 'interviewOrder',
  'timezone must be a valid IANA time zone': 'timezoneInvalid',
  'Recommendation resume has no successful parse result': 'resumeNotReady',
  'Application resume has no successful parse result': 'resumeNotReady',
  'Set a default resume before requesting job recommendations': 'resumeSelectionRequired',
  'Default resume has no current version': 'resumeSelectionRequired',
  'Default resume current version could not be resolved': 'resumeSelectionRequired',
  'Resume version not found': 'resumeSelectionRequired',
  'Active matching pipeline is not configured': 'serviceUnavailable',
};

const STAGE_TRANSITION_PATTERN =
  /^Invalid application stage transition: (APPLIED|SCREENING|SHORTLISTED|INTERVIEW|OFFER|HIRED|REJECTED|WITHDRAWN) -> (APPLIED|SCREENING|SHORTLISTED|INTERVIEW|OFFER|HIRED|REJECTED|WITHDRAWN)$/;

const RESUME_ERROR_CODES: Record<string, ErrorSuffix> = {
  SOURCE_FILE_UNAVAILABLE: 'fileUnavailable',
  SOURCE_FILE_EMPTY: 'fileEmpty',
  PDF_NO_PAGES: 'fileEmpty',
  SOURCE_FILE_TOO_LARGE: 'fileTooLarge',
  PDF_TOO_LARGE: 'fileTooLarge',
  INVALID_PDF: 'pdfInvalid',
  INVALID_PDF_HEADER: 'pdfInvalid',
  PDF_ENCRYPTED: 'pdfProtected',
  PDF_TOO_MANY_PAGES: 'pdfPages',
  NO_EXTRACTABLE_TEXT: 'pdfTextMissing',
  AI_TIMEOUT: 'analysisRetry',
  AI_UNAVAILABLE: 'analysisRetry',
  AI_RUN_STALE: 'analysisRetry',
  PDF_IMAGE_BUDGET_EXCEEDED: 'pdfImageBudget',
  OCR_BUSY: 'analysisRetry',
  OCR_TIMEOUT: 'analysisRetry',
  PARSER_PIPELINE_SUPERSEDED: 'analysisRetry',
  PARSER_PIPELINE_NOT_CONFIGURED: 'analysisRetry',
};

const JOB_INTELLIGENCE_ERROR_CODES: Record<string, ErrorSuffix> = {
  AI_INPUT_STALE: 'analysisInputChanged',
  AI_TIMEOUT: 'analysisRetry',
  AI_UNAVAILABLE: 'analysisRetry',
  AI_RUN_STALE: 'analysisRetry',
  PARSER_PIPELINE_SUPERSEDED: 'analysisRetry',
  PARSER_PIPELINE_NOT_CONFIGURED: 'analysisRetry',
};

const RECOMMENDATION_ERROR_CODES: Record<string, ErrorSuffix> = {
  RECOMMENDATION_RESUME_REQUIRED: 'recommendationResumeRequired',
  RECOMMENDATION_PARSE_REQUIRED: 'recommendationParseRequired',
  RECOMMENDATION_SOURCE_TEXT_MISSING: 'recommendationSourceTextMissing',
  RECOMMENDATIONS_OPTED_OUT: 'recommendationsOptedOut',
  RECOMMENDATION_SOURCE_CHANGED: 'analysisInputChanged',
  RECOMMENDATION_CORPUS_CHANGED: 'analysisInputChanged',
  RECOMMENDATION_SOURCE_UNAVAILABLE: 'recommendationsUnavailable',
  RECOMMENDATION_CORPUS_INVALID: 'recommendationsUnavailable',
  RECOMMENDATION_INDEX_INCOMPLETE: 'recommendationsUnavailable',
  RECOMMENDATION_RETRIEVAL_INCOMPLETE: 'recommendationsUnavailable',
  RECOMMENDATION_RETRIEVAL_INVALID: 'recommendationsUnavailable',
  RECOMMENDATION_EMBEDDING_PROFILE_INVALID: 'recommendationsUnavailable',
  RECOMMENDATION_EMBEDDING_PROFILE_CHANGED: 'recommendationsUnavailable',
  RECOMMENDATION_LLM_PROFILE_CHANGED: 'recommendationsUnavailable',
  RECOMMENDATION_JOB_CONTEXTS_EMPTY: 'recommendationsUnavailable',
  RECOMMENDATION_ASSESSMENT_FAILED: 'recommendationsUnavailable',
  RECOMMENDATION_FAILED: 'recommendationsUnavailable',
  LLM_DISABLED: 'recommendationsUnavailable',
  LLM_RUNTIME_LOADING: 'recommendationsUnavailable',
  LLM_BUSY: 'recommendationsUnavailable',
  LLM_TIMEOUT: 'recommendationsUnavailable',
  LLM_MODEL_LOAD_FAILED: 'recommendationsUnavailable',
  LLM_CONFIG_INVALID: 'recommendationsUnavailable',
  LLM_GENERATION_FAILED: 'recommendationsUnavailable',
  LLM_INVALID_JSON: 'recommendationsUnavailable',
  PAIR_ASSESSMENT_INVALID_OUTPUT: 'recommendationsUnavailable',
  PAIR_ASSESSMENT_INVALID_EVIDENCE: 'recommendationsUnavailable',
  RECOMMENDATION_CONTEXT_TOO_LARGE: 'recommendationsUnavailable',
};

export function setErrorTranslator(fn: TranslatorFn | null): void {
  translator = fn;
}

export function translateError(
  key: ErrorMessageKey,
  values?: Record<string, string | number>,
): string {
  if (translator) return translator(key, values);
  const suffix = key.slice('errors.'.length) as ErrorSuffix;
  let text = EN_ERRORS[suffix] ?? key;
  for (const [name, value] of Object.entries(values ?? {})) {
    text = text.replace(`{${name}}`, String(value));
  }
  return text;
}

function errorKey(suffix: ErrorSuffix): ErrorMessageKey {
  return `errors.${suffix}`;
}

function suffixForMessage(message: string): ErrorSuffix | null {
  if (STAGE_TRANSITION_PATTERN.test(message)) return 'stageNotAllowed';
  return MESSAGE_TO_SUFFIX[message] ?? null;
}

export function translateApiError(
  error: {
    readonly status: number;
    readonly code: string | undefined;
    readonly messages: readonly string[];
  },
  fallback: string,
): string {
  const { status, code, messages } = error;
  if (code === 'AUTH_REFRESH_CONFLICT') return translateError(errorKey('sessionChangedRetry'));
  if (code === 'AUTH_SESSION_CHANGED') return translateError(errorKey('authSessionChanged'));
  if (code === 'RECRUITER_REQUEST_CHANGED') {
    return translateError(errorKey('recruiterRequestChanged'));
  }
  const recommendationSuffix = code ? RECOMMENDATION_ERROR_CODES[code] : undefined;
  if (recommendationSuffix) return translateError(errorKey(recommendationSuffix));
  if (status >= 500 || code === 'QUEUE_UNAVAILABLE') {
    return translateError(errorKey('serviceUnavailable'));
  }

  const exactStatuses = new Set([400, 401, 403, 404, 409, 410, 413, 415, 422]);
  if (exactStatuses.has(status) && messages.length === 1) {
    const suffix = suffixForMessage(messages[0] as string);
    if (suffix) return translateError(errorKey(suffix));
  }

  if (status === 400 || status === 422) {
    if (messages.length > 0) {
      const translated: string[] = [];
      const seenSuffixes = new Set<ErrorSuffix>();
      let hasUnknown = false;
      for (const message of messages) {
        const suffix = suffixForMessage(message);
        if (suffix) {
          if (!seenSuffixes.has(suffix)) {
            seenSuffixes.add(suffix);
            translated.push(translateError(errorKey(suffix)));
          }
        } else {
          hasUnknown = true;
        }
      }
      if (hasUnknown && !seenSuffixes.has('invalidInput')) {
        seenSuffixes.add('invalidInput');
        translated.push(translateError(errorKey('invalidInput')));
      }
      if (translated.length > 0) return translated.join(' ');
      return translateError(errorKey('invalidInput'));
    }
  }

  switch (status) {
    case 400:
    case 422:
      return translateError(errorKey('invalidInput'));
    case 401:
      return translateError(errorKey('signInRequired'));
    case 403:
      return translateError(errorKey('forbidden'));
    case 404:
      return translateError(errorKey('notFound'));
    case 409:
      return translateError(errorKey('conflict'));
    case 410:
      return translateError(errorKey('fileUnavailable'));
    case 413:
      return translateError(errorKey('fileTooLarge'));
    case 415:
      return translateError(errorKey('fileType'));
    case 429:
      return translateError(errorKey('rateLimited'));
    default:
      return fallback;
  }
}

export function translateProcessingError(
  kind: 'resume' | 'job-intelligence',
  code: string | null | undefined,
  fallback: string,
): string {
  if (!code) return fallback;
  const map = kind === 'resume' ? RESUME_ERROR_CODES : JOB_INTELLIGENCE_ERROR_CODES;
  const suffix = map[code];
  return suffix ? translateError(errorKey(suffix)) : fallback;
}
