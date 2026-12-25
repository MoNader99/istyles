import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.service.js';
import { SecurityEventsModule } from './common/security-events.js';
import { AiModule } from './ai/ai.module.js';
import { AuthService } from './auth/auth.service.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthController } from './auth/auth.controller.js';
import { AssetsService } from './assets/assets.service.js';
import { AssetsController } from './assets/assets.controller.js';
import { LocalFsStorageDriver, StorageDriver } from './storage/storage.driver.js';
import { HealthController } from './health/health.controller.js';
import { ProfileController } from './profile/profile.controller.js';
import { ConsentService } from './consent/consent.service.js';
import { ConsentController } from './consent/consent.controller.js';
import { QuotaService } from './billing/quota.service.js';
import { BillingController } from './billing/billing.controller.js';
import { JobsService } from './jobs/jobs.service.js';
import { JobsController } from './jobs/jobs.controller.js';
import { WardrobeService } from './wardrobe/wardrobe.service.js';
import { WardrobeController } from './wardrobe/wardrobe.controller.js';
import { OutfitsController } from './outfits/outfits.controller.js';
import { TryOnService } from './tryon/tryon.service.js';
import { TryOnController } from './tryon/tryon.controller.js';
import { RecommendationsController, RecommendationsService } from './recommendations/recommendations.js';
import { PosesController, PosesService } from './poses/poses.js';
import { ChangesController, ChangesService } from './changes/changes.js';
import { AccountController } from './account/account.controller.js';
import { TodayController } from './today/today.controller.js';
import { TodayService } from './today/today.service.js';
import { TodayFeedService } from './today/feed.service.js';
import { CoupleController, CoupleService } from './couple/couple.js';

@Module({
  imports: [
    PrismaModule,
    SecurityEventsModule,
    AiModule,
    ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }] }),
  ],
  controllers: [
    HealthController, AuthController, AssetsController, ProfileController, ConsentController, BillingController,
    JobsController, WardrobeController, OutfitsController, TryOnController, RecommendationsController, PosesController, ChangesController, AccountController, TodayController, CoupleController,
  ],
  providers: [
    AuthService, AssetsService, ConsentService, QuotaService, JobsService, WardrobeService, TryOnService, RecommendationsService, PosesService, ChangesService, TodayService, TodayFeedService, CoupleService,
    { provide: StorageDriver, useClass: LocalFsStorageDriver },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
