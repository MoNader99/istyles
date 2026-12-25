-- AlterEnum
ALTER TYPE "AssetKind" ADD VALUE 'GARMENT_FRONT';

-- AlterTable
ALTER TABLE "WardrobeItem" ADD COLUMN     "frontAssetId" UUID;
