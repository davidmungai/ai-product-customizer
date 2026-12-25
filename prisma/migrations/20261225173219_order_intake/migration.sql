-- CreateTable
CREATE TABLE "OrderIntake" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderName" TEXT,
    "orderNumber" TEXT,
    "lineItemId" TEXT NOT NULL,
    "variantId" TEXT,
    "productId" TEXT,
    "productTitle" TEXT,
    "variantTitle" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "customerEmail" TEXT,
    "status" TEXT NOT NULL DEFAULT 'awaiting_buyer',
    "token" TEXT NOT NULL,
    "tokenExpiresAt" DATETIME NOT NULL,
    "prompt" TEXT,
    "presetName" TEXT,
    "generationId" TEXT,
    "designFile" TEXT,
    "designContentType" TEXT,
    "fulfillmentOrderId" TEXT,
    "holdId" TEXT,
    "approvedAt" DATETIME,
    "reminderSentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ShopSettings" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "buttonLabel" TEXT NOT NULL DEFAULT 'Customize with AI',
    "modalTitle" TEXT NOT NULL DEFAULT 'Design it your way',
    "modalIntro" TEXT NOT NULL DEFAULT 'Describe how you want this product to look. Our AI previews the design on this exact product before you add it to your cart.',
    "promptTemplate" TEXT NOT NULL DEFAULT '{{prompt}}. Keep the product''s shape, materials and proportions exactly as shown in the original photo. Photorealistic e-commerce product photography, high detail.',
    "systemPrompt" TEXT NOT NULL DEFAULT 'You are a product photo editor for an online store. Apply the shopper''s requested changes to the product in the reference photo while preserving the product''s identity, shape and framing.',
    "presets" TEXT NOT NULL DEFAULT '',
    "maxPromptLength" INTEGER NOT NULL DEFAULT 280,
    "hourlyLimit" INTEGER NOT NULL DEFAULT 5,
    "monthlyQuota" INTEGER NOT NULL DEFAULT 30,
    "intakeEnabled" BOOLEAN NOT NULL DEFAULT false,
    "intakeTag" TEXT NOT NULL DEFAULT 'custom-order',
    "intakeDeadlineHours" INTEGER NOT NULL DEFAULT 72,
    "intakeHoldFulfillment" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_ShopSettings" ("buttonLabel", "createdAt", "enabled", "hourlyLimit", "maxPromptLength", "modalIntro", "modalTitle", "monthlyQuota", "presets", "promptTemplate", "shop", "systemPrompt", "updatedAt") SELECT "buttonLabel", "createdAt", "enabled", "hourlyLimit", "maxPromptLength", "modalIntro", "modalTitle", "monthlyQuota", "presets", "promptTemplate", "shop", "systemPrompt", "updatedAt" FROM "ShopSettings";
DROP TABLE "ShopSettings";
ALTER TABLE "new_ShopSettings" RENAME TO "ShopSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "OrderIntake_token_key" ON "OrderIntake"("token");

-- CreateIndex
CREATE INDEX "OrderIntake_shop_createdAt_idx" ON "OrderIntake"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "OrderIntake_shop_orderId_idx" ON "OrderIntake"("shop", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderIntake_shop_orderId_lineItemId_key" ON "OrderIntake"("shop", "orderId", "lineItemId");
