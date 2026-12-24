import type { Prisma } from '../../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, 'coupleMember'>;

/** The user's connected partner (their user id), or null. A couple left with one member counts as not connected. */
export async function partnerOf(db: Db, userId: string): Promise<string | null> {
  const me = await db.coupleMember.findUnique({ where: { userId }, select: { coupleId: true } });
  if (!me) return null;
  const other = await db.coupleMember.findFirst({ where: { coupleId: me.coupleId, userId: { not: userId } }, select: { userId: true } });
  return other?.userId ?? null;
}
