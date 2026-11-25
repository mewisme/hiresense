import type { Prisma } from '../../../generated/prisma/client';

/** Province/ward public IDs of a job location, for the `locationId` the clients edit. */
export const jobVersionLocationInclude = {
  provinceLocation: { select: { publicId: true } },
  wardLocation: { select: { publicId: true } },
} satisfies Prisma.JobVersionLocationInclude;

export function toLocationId(item: {
  provinceLocation?: { publicId: string } | null;
  wardLocation?: { publicId: string } | null;
}): string | null {
  return item.wardLocation?.publicId ?? item.provinceLocation?.publicId ?? null;
}

/** Version-level filter: has a location in (province or ward) `locationPublicId`. */
export function jobLocationWhere(
  locationPublicId: string,
): Prisma.JobVersionWhereInput {
  return {
    locations: {
      some: {
        OR: [
          { provinceLocation: { publicId: locationPublicId } },
          { wardLocation: { publicId: locationPublicId } },
        ],
      },
    },
  };
}
