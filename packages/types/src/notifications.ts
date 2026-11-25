export type NotificationWorkspace = 'candidate' | 'recruiter' | 'admin';
export type NotificationEventType =
  | 'APPLICATION_SUBMITTED'
  | 'APPLICATION_WITHDRAWN'
  | 'APPLICATION_STAGE_CHANGED'
  | 'INTERVIEW_CREATED'
  | 'INTERVIEW_RESCHEDULED'
  | 'INTERVIEW_CANCELLED'
  | 'INTERVIEW_CONFIRMED'
  | 'PROCESSING_FAILED'
  | 'RECRUITER_ACCESS_REQUESTED'
  | 'RECRUITER_ACCESS_DECIDED'
  | 'COMPANY_OWNER_CHANGED';
export type NotificationChannel = 'PUSH' | 'EMAIL';
export type NotificationLocale = 'vi' | 'en';
export type NotificationReadStatus = 'ALL' | 'UNREAD' | 'READ';
export type NotificationMessageScalar = string | number | boolean | null;
export type NotificationEventStatus = 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
export type NotificationDeliveryStatus =
  'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED';

export interface NotificationItem {
  id: string;
  workspace: NotificationWorkspace;
  type: NotificationEventType;
  createdAt: string;
  readAt: string | null;
  company: { id: string; name: string } | null;
  job: { id: string; title: string } | null;
  messageKey: string;
  /** Audience-specific scalars only; never documents, private notes, tokens or diagnostics. */
  messageParams: Record<string, NotificationMessageScalar>;
}

export interface NotificationPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface NotificationFilters {
  workspace?: NotificationWorkspace | 'all';
  companyIds?: string[];
  jobIds?: string[];
  types?: NotificationEventType[];
}

export interface NotificationsQuery extends NotificationFilters {
  readStatus?: NotificationReadStatus;
  page?: number;
  limit?: number;
}

export interface NotificationsResponse {
  items: NotificationItem[];
  pagination: NotificationPagination;
  unreadTotal: number;
  unreadByWorkspace: Record<NotificationWorkspace, number>;
  asOf: string;
}

export interface NotificationReadResponse {
  readAt: string;
  targetPath: string;
}

export interface NotificationsReadAllInput extends NotificationFilters {
  /** The asOf instant returned by the list, so later arrivals remain unread. */
  before: string;
}

export type NotificationChannelReason =
  'CONFIG_DISABLED' | 'PUSH_NOT_CONFIGURED' | 'EMAIL_NOT_CONFIGURED' | null;

export interface NotificationChannelCapability {
  enabled: boolean;
  reason: NotificationChannelReason;
}

export interface NotificationChannelCapabilities {
  push: NotificationChannelCapability;
  email: NotificationChannelCapability;
}

export interface NotificationGlobalPreferences {
  pushEnabled: boolean;
  emailEnabled: boolean;
  operationsEnabled: boolean;
}

export type NotificationPreferenceScope =
  { companyId: string; jobId?: never } | { companyId?: never; jobId: string };

export type NotificationPreferenceOverride = NotificationPreferenceScope & {
  workspace: NotificationWorkspace;
  /** Null inherits the next enclosing scope independently for each preference. */
  pushEnabled: boolean | null;
  emailEnabled: boolean | null;
  follow: boolean | null;
};

export interface NotificationPreferencesResponse {
  locale: NotificationLocale;
  globals: Record<NotificationWorkspace, NotificationGlobalPreferences | null>;
  overrides: NotificationPreferenceOverride[];
  channels: NotificationChannelCapabilities;
}

export type UpdateNotificationPreferencesInput = {
  workspace: NotificationWorkspace;
  pushEnabled?: boolean | null;
  emailEnabled?: boolean | null;
} & (
  | {
      companyId?: never;
      jobId?: never;
      follow?: never;
      operationsEnabled?: boolean;
    }
  | (NotificationPreferenceScope & {
      follow?: boolean | null;
      operationsEnabled?: never;
    })
);

export interface UpdateNotificationLocaleInput {
  locale: NotificationLocale;
}

export interface NotificationPushConfigResponse {
  enabled: boolean;
  publicKey: string | null;
}

export interface NotificationPushSubscriptionInput {
  origin: string;
  subscription: {
    endpoint: string;
    /** Epoch milliseconds, matching the native PushSubscription JSON representation. */
    expirationTime: number | null;
    keys: { p256dh: string; auth: string };
  };
}

export interface NotificationPushBinding {
  id: string;
  bindingId: string;
  origin: string;
}

export interface NotificationCurrentPushSubscriptionQuery {
  endpointHash: string;
}

export interface NotificationCurrentPushSubscriptionResponse {
  subscription: (NotificationPushBinding & { active: true }) | null;
}

/** Generic browser payload; detailed source data is fetched only after authorization. */
export interface NotificationPushPayload {
  bindingId: string;
  notificationId?: string;
  workspace: NotificationWorkspace;
  kind: string;
  title: string;
  body: string;
  targetPath: string;
  tag: string;
  expiresAt: string;
}

export type NotificationOperationKind = 'PROCESSING' | 'DELIVERY';

export interface NotificationOperationsQuery {
  kind?: NotificationOperationKind;
  status?: string;
  companyId?: string;
  appliedFrom?: string;
  appliedBefore?: string;
  page?: number;
  limit?: number;
}

export interface NotificationOperationItem {
  kind: NotificationOperationKind;
  sourceType: string;
  sourceId: string;
  company: { id: string; name: string } | null;
  code: string | null;
  status: string;
  attempts: number;
  createdAt: string;
  completedAt: string | null;
  providerAcceptedAt: string | null;
  providerMessageId: string | null;
}

export interface NotificationOperationsResponse {
  items: NotificationOperationItem[];
  pagination: NotificationPagination;
  summary: {
    failedProcessing: number;
    failedDelivery: number;
    pendingDelivery: number;
    oldestPendingAt: string | null;
    channels: NotificationChannelCapabilities;
  };
}
