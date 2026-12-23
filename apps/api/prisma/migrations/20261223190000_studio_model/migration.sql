-- Studio model photos: additive only
ALTER TYPE "AssetKind" ADD VALUE 'BODY_PHOTO_ORIGINAL';
ALTER TYPE "JobType" ADD VALUE 'STUDIO_MODEL';
ALTER TABLE "Asset" ADD COLUMN "sourceAssetId" UUID;
