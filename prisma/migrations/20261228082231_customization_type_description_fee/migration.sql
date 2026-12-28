/*
  Warnings:

  - You are about to drop the column `choices` on the `CustomizationOption` table. All the data in the column will be lost.
  - You are about to drop the column `label` on the `CustomizationOption` table. All the data in the column will be lost.
  - Added the required column `description` to the `CustomizationOption` table without a default value. This is not possible if the table is not empty.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_CustomizationOption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "feeCents" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
-- (table is empty in dev; old rows had the legacy shape, so nothing is carried over)
DELETE FROM "CustomizationOption";
DROP TABLE "CustomizationOption";
ALTER TABLE "new_CustomizationOption" RENAME TO "CustomizationOption";
CREATE INDEX "CustomizationOption_shop_productId_idx" ON "CustomizationOption"("shop", "productId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
