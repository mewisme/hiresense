import type { Prisma } from '../../generated/prisma/client';

export type NotificationChannel = 'push' | 'email';

export interface NotificationPreferenceRow {
  scopeKey: string;
  companyId: bigint | null;
  jobId: bigint | null;
  pushEnabled: boolean | null;
  emailEnabled: boolean | null;
}

export interface NotificationPreferenceScope {
  companyId?: bigint | null;
  jobId?: bigint | null;
}

export interface NotificationChannelPreference {
  pushEnabled: boolean;
  emailEnabled: boolean;
}

/** Inheritance: job > company > global > true. */
export function resolveChannelPreference(
  prefs: readonly NotificationPreferenceRow[],
  scope: NotificationPreferenceScope,
): NotificationChannelPreference {
  const jobPref = scope.jobId
    ? prefs.find((pref) => pref.jobId === scope.jobId)
    : undefined;
  const companyPref = scope.companyId
    ? prefs.find((pref) => pref.companyId === scope.companyId)
    : undefined;
  const globalPref = prefs.find((pref) => pref.scopeKey === 'GLOBAL');
  return {
    pushEnabled:
      jobPref?.pushEnabled ??
      companyPref?.pushEnabled ??
      globalPref?.pushEnabled ??
      true,
    emailEnabled:
      jobPref?.emailEnabled ??
      companyPref?.emailEnabled ??
      globalPref?.emailEnabled ??
      true,
  };
}

interface PreferenceDb {
  notificationPreference: {
    findMany(args: {
      where: Prisma.NotificationPreferenceWhereInput;
    }): Promise<NotificationPreferenceRow[]>;
  };
}

/**
 * One query for a recipient+workspace covering every scope the given items
 * can inherit from, then a per-item channel filter.
 */
export async function filterItemsByChannelPreference<
  T extends { event: NotificationPreferenceScope },
>(
  db: PreferenceDb,
  userId: bigint,
  workspace: string,
  items: readonly T[],
  channel: NotificationChannel,
): Promise<T[]> {
  if (items.length === 0) return [];
  const companyIds = [
    ...new Set(
      items.flatMap((item) =>
        item.event.companyId ? [item.event.companyId] : [],
      ),
    ),
  ];
  const jobIds = [
    ...new Set(
      items.flatMap((item) => (item.event.jobId ? [item.event.jobId] : [])),
    ),
  ];
  const prefs = await db.notificationPreference.findMany({
    where: {
      userId,
      workspace,
      OR: [
        { scopeKey: 'GLOBAL' },
        ...(companyIds.length ? [{ companyId: { in: companyIds } }] : []),
        ...(jobIds.length ? [{ jobId: { in: jobIds } }] : []),
      ],
    },
  });
  return items.filter((item) => {
    const resolved = resolveChannelPreference(prefs, item.event);
    return channel === 'push' ? resolved.pushEnabled : resolved.emailEnabled;
  });
}
