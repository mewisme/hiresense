import type { Prisma } from '../../../generated/prisma/client';

type ResumeVersionWithFile = Prisma.ResumeVersionGetPayload<{
  include: { fileObject: true };
}>;

export function toResumeVersionResponse(version: ResumeVersionWithFile) {
  return {
    id: version.publicId,
    versionNo: version.versionNo,
    createdAt: version.createdAt,
    file: {
      // FileObject has no publicId; omit numeric id.
      originalFilename: version.fileObject.originalFilename,
      mimeType: version.fileObject.mimeType,
      sizeBytes: version.fileObject.sizeBytes.toString(),
      sha256: version.fileObject.sha256,
      status: version.fileObject.status,
    },
  };
}

/** `name` is the effective display name; the flags explain where it came from. */
export function toResumeNameResponse(resume: {
  name: string;
  suggestedName: string | null;
  nameIsCustom: boolean;
}) {
  return {
    name: resume.name,
    suggestedName: resume.suggestedName,
    nameIsCustom: resume.nameIsCustom,
  };
}
