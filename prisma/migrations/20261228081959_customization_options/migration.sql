-- CreateTable
CREATE TABLE "CustomizationOption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'choice',
    "required" BOOLEAN NOT NULL DEFAULT false,
    "feeCents" INTEGER NOT NULL DEFAULT 0,
    "choices" TEXT NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Generation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "productTitle" TEXT,
    "prompt" TEXT NOT NULL,
    "presetId" TEXT,
    "presetName" TEXT,
    "finalPrompt" TEXT NOT NULL,
    "sourceImageUrl" TEXT NOT NULL,
    "imageFile" TEXT,
    "contentType" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "surface" TEXT NOT NULL DEFAULT 'product',
    "ipHash" TEXT,
    "addedToCart" BOOLEAN NOT NULL DEFAULT false,
    "customizations" TEXT,
    "totalFeeCents" INTEGER NOT NULL DEFAULT 0,
    "orderId" TEXT,
    "orderName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Generation" ("addedToCart", "contentType", "createdAt", "error", "finalPrompt", "id", "imageFile", "ipHash", "orderId", "orderName", "presetId", "presetName", "productId", "productTitle", "prompt", "shop", "sourceImageUrl", "status", "surface", "updatedAt", "variantId") SELECT "addedToCart", "contentType", "createdAt", "error", "finalPrompt", "id", "imageFile", "ipHash", "orderId", "orderName", "presetId", "presetName", "productId", "productTitle", "prompt", "shop", "sourceImageUrl", "status", "surface", "updatedAt", "variantId" FROM "Generation";
DROP TABLE "Generation";
ALTER TABLE "new_Generation" RENAME TO "Generation";
CREATE INDEX "Generation_shop_createdAt_idx" ON "Generation"("shop", "createdAt");
CREATE INDEX "Generation_shop_ipHash_createdAt_idx" ON "Generation"("shop", "ipHash", "createdAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "CustomizationOption_shop_productId_idx" ON "CustomizationOption"("shop", "productId");
