/**
 * Verifies the PCD personal-data controls end to end against the local DB:
 *   - PII encryption roundtrip (AES-256-GCM)
 *   - retention sweep deletes old rows/files and keeps fresh ones
 *   - purgeShopData removes everything for a shop
 *
 * Run: npx tsx scripts/verify-pii-controls.ts
 */
import fs from "node:fs/promises";
import path from "node:path";
import prisma from "../app/db.server";
import { decryptPii, encryptPii, isPiiEncryptionConfigured } from "../app/lib/crypto.server";
import { purgeShopData, retentionDays, runRetentionSweep } from "../app/lib/retention.server";
import { storageDir } from "../app/lib/storage.server";

const SHOP = "aic-verify-controls.myshopify.com";
const DAY = 24 * 60 * 60 * 1000;

let failed = 0;
let total = 0;
function check(name: string, pass: boolean, detail = "") {
  total++;
  if (!pass) failed++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  -- ${detail}` : ""}`);
}

async function main() {
  // --- 1. encryption ---------------------------------------------------------
  check("PII_ENCRYPTION_KEY is configured", isPiiEncryptionConfigured());
  const email = "buyer.verify@example.com";
  const encrypted = encryptPii(email) ?? "";
  check("encryptPii yields ciphertext without plaintext", encrypted.startsWith("enc:v1:") && !encrypted.includes(email));
  check("decryptPii roundtrips the email", decryptPii(encrypted) === email);
  check("legacy plaintext rows still read", decryptPii("legacy@example.com") === "legacy@example.com");

  // --- 2. retention sweep ------------------------------------------------------
  await purgeShopData(SHOP); // clean slate
  const now = Date.now();
  const oldDate = new Date(now - (retentionDays() + 5) * DAY);
  const freshDate = new Date(now - 1 * DAY);

  const storage = storageDir();
  await fs.mkdir(storage, { recursive: true });
  const oldImage = `verify-old-${Date.now()}.png`;
  const freshImage = `verify-fresh-${Date.now()}.png`;
  await fs.writeFile(path.join(storage, oldImage), "old");
  await fs.writeFile(path.join(storage, freshImage), "fresh");

  const oldIntake = await prisma.orderIntake.create({
    data: {
      shop: SHOP,
      orderId: "gid://shopify/Order/9001",
      lineItemId: "9001",
      token: "v".repeat(24) + "old1",
      tokenExpiresAt: oldDate,
      customerEmail: encryptPii(email),
      createdAt: oldDate,
    },
  });
  const freshIntake = await prisma.orderIntake.create({
    data: {
      shop: SHOP,
      orderId: "gid://shopify/Order/9002",
      lineItemId: "9002",
      token: "v".repeat(24) + "new2",
      tokenExpiresAt: new Date(now + DAY),
      customerEmail: encryptPii(email),
      createdAt: freshDate,
    },
  });
  const oldGen = await prisma.generation.create({
    data: {
      shop: SHOP,
      productId: "9001",
      prompt: "old",
      finalPrompt: "old",
      sourceImageUrl: "x",
      imageFile: oldImage,
      status: "done",
      createdAt: oldDate,
    },
  });
  const freshGen = await prisma.generation.create({
    data: {
      shop: SHOP,
      productId: "9002",
      prompt: "fresh",
      finalPrompt: "fresh",
      sourceImageUrl: "x",
      imageFile: freshImage,
      status: "done",
      createdAt: freshDate,
    },
  });
  const oldLog = await prisma.dataAccessLog.create({
    data: { shop: SHOP, actor: "merchant", action: "intake.list", createdAt: oldDate },
  });

  const sweep = await runRetentionSweep();

  check("old intake deleted", (await prisma.orderIntake.findUnique({ where: { id: oldIntake.id } })) === null, `sweep deleted ${sweep.intakesDeleted} intake(s)`);
  check("fresh intake kept", (await prisma.orderIntake.findUnique({ where: { id: freshIntake.id } })) !== null);
  check("old generation deleted", (await prisma.generation.findUnique({ where: { id: oldGen.id } })) === null, `sweep deleted ${sweep.generationsDeleted} generation(s)`);
  check("fresh generation kept", (await prisma.generation.findUnique({ where: { id: freshGen.id } })) !== null);
  check("old access log deleted", (await prisma.dataAccessLog.findUnique({ where: { id: oldLog.id } })) === null, `sweep deleted ${sweep.accessLogsDeleted} log(s)`);
  check("old image file deleted", !(await fs.access(path.join(storage, oldImage)).then(() => true).catch(() => false)), `sweep deleted ${sweep.filesDeleted} file(s)`);
  check("fresh image file kept", await fs.access(path.join(storage, freshImage)).then(() => true).catch(() => false));

  // --- 3. uninstall purge ------------------------------------------------------
  await purgeShopData(SHOP);
  const remaining = {
    intakes: await prisma.orderIntake.count({ where: { shop: SHOP } }),
    generations: await prisma.generation.count({ where: { shop: SHOP } }),
    accessLogs: await prisma.dataAccessLog.count({ where: { shop: SHOP } }),
  };
  check("purgeShopData removes all shop rows", remaining.intakes === 0 && remaining.generations === 0 && remaining.accessLogs === 0, JSON.stringify(remaining));
  check("purgeShopData removes stored image", !(await fs.access(path.join(storage, freshImage)).then(() => true).catch(() => false)));

  console.log(`\n${total - failed}/${total} checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
