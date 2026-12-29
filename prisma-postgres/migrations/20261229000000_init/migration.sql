-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" TIMESTAMP(3),
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT,
    "collaborator" BOOLEAN DEFAULT false,
    "emailVerified" BOOLEAN DEFAULT false,
    "refreshToken" TEXT,
    "refreshTokenExpires" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopSettings" (
    "shop" TEXT NOT NULL,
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
    "cartTransformId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopSettings_pkey" PRIMARY KEY ("shop")
);

-- CreateTable
CREATE TABLE "OrderIntake" (
    "id" TEXT NOT NULL,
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
    "tokenExpiresAt" TIMESTAMP(3) NOT NULL,
    "prompt" TEXT,
    "presetName" TEXT,
    "generationId" TEXT,
    "designFile" TEXT,
    "designContentType" TEXT,
    "fulfillmentOrderId" TEXT,
    "holdId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "reminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderIntake_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Generation" (
    "id" TEXT NOT NULL,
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
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Generation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataAccessLog" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DataAccessLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductRule" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "allowFreeform" BOOLEAN NOT NULL DEFAULT true,
    "allowedPresets" TEXT NOT NULL DEFAULT '',
    "surchargeCents" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomizationOption" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "feeCents" INTEGER NOT NULL DEFAULT 0,
    "inputMode" TEXT NOT NULL DEFAULT 'free',
    "choices" TEXT NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomizationOption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrderIntake_token_key" ON "OrderIntake"("token");

-- CreateIndex
CREATE INDEX "OrderIntake_shop_createdAt_idx" ON "OrderIntake"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "OrderIntake_shop_orderId_idx" ON "OrderIntake"("shop", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderIntake_shop_orderId_lineItemId_key" ON "OrderIntake"("shop", "orderId", "lineItemId");

-- CreateIndex
CREATE INDEX "Generation_shop_createdAt_idx" ON "Generation"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "Generation_shop_ipHash_createdAt_idx" ON "Generation"("shop", "ipHash", "createdAt");

-- CreateIndex
CREATE INDEX "DataAccessLog_shop_createdAt_idx" ON "DataAccessLog"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "ProductRule_shop_idx" ON "ProductRule"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "ProductRule_shop_productId_key" ON "ProductRule"("shop", "productId");

-- CreateIndex
CREATE INDEX "CustomizationOption_shop_productId_idx" ON "CustomizationOption"("shop", "productId");

