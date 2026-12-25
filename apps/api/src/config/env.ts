import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string().url(),
  STORAGE_DIR: z.string().min(1),
  /** The mannequin viewer page and its CC0 body meshes (packages/mannequin/assets), served at /mannequin/ for the app's WebView. Relative to the working directory, like STORAGE_DIR. */
  MANNEQUIN_DIR: z.string().min(1).default('../../packages/mannequin/assets'),
  STORAGE_MASTER_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes base64'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  AI_PROVIDER: z.enum(['mock', 'local']).default('mock'),
  /** Try-on can stay on the mock while garment processing runs locally (try-on peaks ~7.5 GB). Defaults to AI_PROVIDER. */
  AI_TRYON_PROVIDER: z.enum(['mock', 'local', 'render']).optional(),
  /** Seeds per outfit render (each seed = one candidate image; more = slower). */
  RENDER_SEEDS: z.string().regex(/^\d+(,\d+){0,3}$/).default('1'),
  LOCAL_AI_URL: z.string().url().default('http://127.0.0.1:8100'),
  /** Turn each try-on upload into an AI studio photo (poses.ts). 'off' keeps uploads as they are. */
  STUDIO_MODEL_ON_UPLOAD: z.enum(['on', 'off']).default('on'),
  /** Suggest try-on dress rules from each try-on upload (local AI; profile.styleHints). */
  DRESS_HINTS_ON_UPLOAD: z.enum(['on', 'off']).default('on'),
  ANTHROPIC_API_KEY: z.string().optional().default(''),
  JOB_CONCURRENCY: z.coerce.number().int().min(0).max(8).default(1),
  JOB_DEFAULT_TIMEOUT_SEC: z.coerce.number().int().min(5).max(900).default(120),
  JOB_POLL_MS: z.coerce.number().int().min(50).default(1000),
  MAX_UPLOAD_BYTES: z.coerce.number().int().default(15 * 1024 * 1024),
  AUTH_REGISTER_LIMIT_PER_MIN: z.coerce.number().int().default(5),
  AUTH_LOGIN_LIMIT_PER_MIN: z.coerce.number().int().default(10),
  /** Partner-code attempts per minute (couple dressing): codes must not be guessable by trying. */
  COUPLE_LINK_LIMIT_PER_MIN: z.coerce.number().int().default(10),
  IMPORT_TEST_ALLOW_HOSTS: z.string().default(''), // comma-separated exact hosts; tests only, never set in dev/prod
});

export type Env = z.infer<typeof schema>;
let cached: Env | undefined;
export function env(): Env {
  if (!cached) cached = schema.parse(process.env);
  return cached;
}
export function resetEnvForTests() {
  cached = undefined;
}
