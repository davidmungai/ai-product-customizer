-- AlterTable
ALTER TABLE "ShopSettings" ADD COLUMN "cartTransformId" TEXT;

-- CreateTable
CREATE TABLE "ProductRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "allowFreeform" BOOLEAN NOT NULL DEFAULT true,
    "allowedPresets" TEXT NOT NULL DEFAULT '',
    "surchargeCents" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "ProductRule_shop_idx" ON "ProductRule"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "ProductRule_shop_productId_key" ON "ProductRule"("shop", "productId");
