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
    "inputMode" TEXT NOT NULL DEFAULT 'free',
    "choices" TEXT NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_CustomizationOption" ("createdAt", "description", "feeCents", "id", "productId", "required", "shop", "sortOrder", "type", "updatedAt") SELECT "createdAt", "description", "feeCents", "id", "productId", "required", "shop", "sortOrder", "type", "updatedAt" FROM "CustomizationOption";
DROP TABLE "CustomizationOption";
ALTER TABLE "new_CustomizationOption" RENAME TO "CustomizationOption";
CREATE INDEX "CustomizationOption_shop_productId_idx" ON "CustomizationOption"("shop", "productId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
