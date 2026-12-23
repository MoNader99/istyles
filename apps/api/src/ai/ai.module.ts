import { Global, Module } from '@nestjs/common';
import { AI_PROVIDER, TRYON_PROVIDER, type AiProvider } from './provider.js';
import { MockAiProvider } from './mock.provider.js';
import { LocalAiProvider } from './local.provider.js';
import { RenderTryOnProvider } from './render.provider.js';
import { env } from '../config/env.js';

const make = (k: 'mock' | 'local' | 'render'): AiProvider =>
  k === 'render' ? new RenderTryOnProvider() : k === 'local' ? new LocalAiProvider() : new MockAiProvider();

@Global()
@Module({
  providers: [
    { provide: AI_PROVIDER, useFactory: () => make(env().AI_PROVIDER) },
    { provide: TRYON_PROVIDER, inject: [AI_PROVIDER], useFactory: (ai: AiProvider) => {
      const want = env().AI_TRYON_PROVIDER ?? env().AI_PROVIDER;
      return want === env().AI_PROVIDER ? ai : make(want);
    } },
  ],
  exports: [AI_PROVIDER, TRYON_PROVIDER],
})
export class AiModule {}
