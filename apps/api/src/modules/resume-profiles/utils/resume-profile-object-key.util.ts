import { randomUUID } from 'node:crypto';

export type ResumeProfileObjectKind = 'profiles' | 'corrections';

export function createResumeProfileObjectKey(
  kind: ResumeProfileObjectKind,
  parentId: bigint,
): string {
  return `${kind}/${parentId.toString()}/${randomUUID()}.json`;
}
