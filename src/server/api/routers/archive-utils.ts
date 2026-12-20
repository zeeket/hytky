import type { PrismaClient } from '@prisma/client';
import { TRPCError } from '@trpc/server';

export const assertNotArchiveCategory = async (
  prisma: PrismaClient,
  categoryId: number
): Promise<void> => {
  let currentId: number | null = categoryId;
  while (currentId !== null) {
    const cat: { isArchive: boolean; parentCategoryId: number | null } | null =
      await prisma.category.findUnique({
        where: { id: currentId },
        select: { isArchive: true, parentCategoryId: true },
      });
    if (!cat) return;
    if (cat.isArchive) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'Arkistoon ei voi luoda uusia viestejä tai lankoja.',
      });
    }
    currentId = cat.parentCategoryId;
  }
};
