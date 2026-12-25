-- CreateTable
CREATE TABLE "ShopSettings" (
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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Generation" (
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
    "orderId" TEXT,
    "orderName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "Generation_shop_createdAt_idx" ON "Generation"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "Generation_shop_ipHash_createdAt_idx" ON "Generation"("shop", "ipHash", "createdAt");
