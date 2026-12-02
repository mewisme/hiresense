import { BadRequestException } from '@nestjs/common';

export const JOB_APPLICATION_DEADLINE_EXPIRED =
  'JOB_APPLICATION_DEADLINE_EXPIRED';

/** A job accepts applications while it has no deadline or the deadline is still ahead. */
export function isApplicationDeadlineOpen(
  deadline: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  return deadline == null || deadline.getTime() > now.getTime();
}

export function assertApplicationDeadlineOpen(
  deadline: Date | null | undefined,
  now: Date = new Date(),
): void {
  if (isApplicationDeadlineOpen(deadline, now)) return;
  throw new BadRequestException({
    code: JOB_APPLICATION_DEADLINE_EXPIRED,
    message:
      'The pinned job version application deadline has passed; edit and publish a new version instead',
  });
}
