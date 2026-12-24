-- CreateEnum
CREATE TYPE "SuggestionStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED');

-- AlterEnum
ALTER TYPE "OutfitSource" ADD VALUE 'PARTNER';

-- AlterTable
ALTER TABLE "SubscriptionPlan" ADD COLUMN     "premium" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "PartnerCode" (
    "userId" UUID NOT NULL,
    "code" VARCHAR(16) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerCode_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "Couple" (
    "id" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Couple_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoupleMember" (
    "userId" UUID NOT NULL,
    "coupleId" UUID NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoupleMember_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "PartnerSuggestion" (
    "id" UUID NOT NULL,
    "coupleId" UUID NOT NULL,
    "fromUserId" UUID NOT NULL,
    "toUserId" UUID NOT NULL,
    "itemIds" UUID[],
    "withItemIds" UUID[],
    "name" VARCHAR(120) NOT NULL,
    "occasion" VARCHAR(60),
    "note" VARCHAR(280),
    "status" "SuggestionStatus" NOT NULL DEFAULT 'PENDING',
    "outfitId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),

    CONSTRAINT "PartnerSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PartnerCode_code_key" ON "PartnerCode"("code");

-- CreateIndex
CREATE INDEX "CoupleMember_coupleId_idx" ON "CoupleMember"("coupleId");

-- CreateIndex
CREATE INDEX "PartnerSuggestion_toUserId_status_createdAt_idx" ON "PartnerSuggestion"("toUserId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "PartnerSuggestion_fromUserId_createdAt_idx" ON "PartnerSuggestion"("fromUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "PartnerCode" ADD CONSTRAINT "PartnerCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoupleMember" ADD CONSTRAINT "CoupleMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoupleMember" ADD CONSTRAINT "CoupleMember_coupleId_fkey" FOREIGN KEY ("coupleId") REFERENCES "Couple"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerSuggestion" ADD CONSTRAINT "PartnerSuggestion_coupleId_fkey" FOREIGN KEY ("coupleId") REFERENCES "Couple"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerSuggestion" ADD CONSTRAINT "PartnerSuggestion_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerSuggestion" ADD CONSTRAINT "PartnerSuggestion_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A suggestion always goes to the other partner.
ALTER TABLE "PartnerSuggestion" ADD CONSTRAINT "PartnerSuggestion_not_self" CHECK ("fromUserId" <> "toUserId");

-- Existing paid tiers are premium (founder = private testing, counted as premium).
UPDATE "SubscriptionPlan" SET "premium" = true WHERE "code" IN ('founder', 'plus', 'pro');
