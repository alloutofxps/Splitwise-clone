import { prisma } from "@/lib/db";
import { NotFoundError, ValidationError } from "@/lib/errors";
import type { Prisma } from "@/generated/prisma/client";
import { forgetKeyChecks } from "./way-back";

/**
 * The live device link with this hash, or the reason there isn't one. Reads
 * only: spending it is up to the caller, who may need to do it in a transaction.
 */
export async function liveDeviceLink(codeHash: string) {
  const link = await prisma.deviceLink.findUnique({
    where: { codeHash },
    include: { person: true },
  });
  if (!link || link.person.deletedAt) {
    throw new NotFoundError("That link doesn't work. Ask for a new code.");
  }
  if (link.usedAt) throw new ValidationError("That code has already been used. Ask for a new one.");
  if (link.expiresAt.getTime() < Date.now()) {
    throw new ValidationError("That code has run out. Ask for a new one.");
  }
  return link;
}

/**
 * Called as a code is spent, in the same transaction. If it was made on the
 * server for someone locked out (scripts/let-in.mjs, LET-IN.md), its record
 * says it was used, and Home asks them to back up their account again, as it
 * does after friends help them in.
 */
export async function spendLetIn(tx: Prisma.TransactionClient, link: { id: string; personId: string }) {
  const spent = await tx.letIn.updateMany({ where: { deviceLinkId: link.id, usedAt: null }, data: { usedAt: new Date() } });
  if (spent.count > 0) await forgetKeyChecks(tx, link.personId);
}
