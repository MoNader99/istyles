-- Try-on dress rules: additive only
ALTER TABLE "Profile" ADD COLUMN "baseLayer" VARCHAR(16);
ALTER TABLE "Profile" ADD COLUMN "hijab" BOOLEAN;
ALTER TABLE "Profile" ADD COLUMN "styleHints" JSONB;
