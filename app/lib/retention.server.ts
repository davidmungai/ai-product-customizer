import fs from "node:fs/promises";
import path from "node:path";
import prisma from "../db.server";
import { storageDir } from "./storage.server";
import "./env.server";

/**
 * Data retention (Shopify PCD "retention periods").
 *
 * Personal data and generated images are deleted automatically once they are
 * older than DATA_RETENTION_DAYS (default 90). The sweep is opportunistic
 * (runs at most once per hour per process when an admin/proof page is loaded)
 * and idempotent, so running it repeatedly is safe. `purgeShopData` removes
 * everything for a shop immediately on app/uninstalled.
 *
 * Policy: docs/policies/data-protection.md
 */

export const DEFAULT_RETENTION_DAYS = 90;

export function retentionDays(): number {
  const raw = Number(process.env.DATA_RETENTION_DAYS ?? "");
  if (Number.isFinite(raw) && raw >= 1 && raw <= 3650) return Math.floor(raw);
  return DEFAULT_RETENTION_DAYS;
}

const SAFE_FILENAME = /^[a-zA-Z0-9_-]+\.[a-z0-9]+$/;

async function deleteStoredFiles(filenames: string[]): Promise<number> {
  let deleted = 0;
  for (const name of filenames) {
    if (!name || !SAFE_FILENAME.test(name)) continue;
    try {
      await fs.unlink(path.join(storageDir(), name));
      deleted++;
    } catch {
      /* already gone */
    }
  }
  return deleted;
}

export interface RetentionSweepResult {
  cutoff: string;
  retentionDays: number;
  intakesDeleted: number;
  generationsDeleted: number;
  accessLogsDeleted: number;
  filesDeleted: number;
}

/** Delete rows/files older than the retention window. */
export async function runRetentionSweep(now: Date = new Date()): Promise<RetentionSweepResult> {
  const days = retentionDays();
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  const oldIntakes = await prisma.orderIntake.findMany({
    where: { createdAt: { lt: cutoff } },
    select: { designFile: true },
  });
  const intakes = await prisma.orderIntake.deleteMany({ where: { createdAt: { lt: cutoff } } });

  const oldGenerations = await prisma.generation.findMany({
    where: { createdAt: { lt: cutoff } },
    select: { imageFile: true },
  });
  const generations = await prisma.generation.deleteMany({ where: { createdAt: { lt: cutoff } } });

  const logs = await prisma.dataAccessLog.deleteMany({ where: { createdAt: { lt: cutoff } } });

  // Delete only files that no surviving row still references.
  const [keptIntakes, keptGenerations] = await Promise.all([
    prisma.orderIntake.findMany({ where: { designFile: { not: null } }, select: { designFile: true } }),
    prisma.generation.findMany({ where: { imageFile: { not: null } }, select: { imageFile: true } }),
  ]);
  const stillReferenced = new Set<string>(
    [...keptIntakes.map((r) => r.designFile), ...keptGenerations.map((r) => r.imageFile)].filter(
      (f): f is string => Boolean(f),
    ),
  );
  const candidates = [
    ...oldIntakes.map((r) => r.designFile),
    ...oldGenerations.map((r) => r.imageFile),
  ].filter((f): f is string => Boolean(f) && !stillReferenced.has(f as string));
  const filesDeleted = await deleteStoredFiles([...new Set(candidates)]);

  return {
    cutoff: cutoff.toISOString(),
    retentionDays: days,
    intakesDeleted: intakes.count,
    generationsDeleted: generations.count,
    accessLogsDeleted: logs.count,
    filesDeleted,
  };
}

let lastSweepAt = 0;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/** Throttled sweep, safe to call from any loader. */
export async function maybeRunRetentionSweep(): Promise<void> {
  const now = Date.now();
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = now;
  try {
    await runRetentionSweep();
  } catch {
    console.warn("[retention] sweep failed");
  }
}

/** Delete every record and file stored for a shop (app/uninstalled). */
export async function purgeShopData(shop: string): Promise<void> {
  const [intakes, generations] = await Promise.all([
    prisma.orderIntake.findMany({ where: { shop }, select: { designFile: true } }),
    prisma.generation.findMany({ where: { shop }, select: { imageFile: true } }),
  ]);
  const files = [
    ...new Set(
      [...intakes.map((r) => r.designFile), ...generations.map((r) => r.imageFile)].filter(
        (f): f is string => Boolean(f),
      ),
    ),
  ];
  await deleteStoredFiles(files);
  await prisma.dataAccessLog.deleteMany({ where: { shop } });
  await prisma.orderIntake.deleteMany({ where: { shop } });
  await prisma.generation.deleteMany({ where: { shop } });
  await prisma.shopSettings.deleteMany({ where: { shop } });
  await prisma.session.deleteMany({ where: { shop } });
}
