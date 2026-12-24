import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.NODE_ENV = 'test';
// TEST_DATABASE_URL lets a second checkout (a git worktree) test against its own database.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://istyles:istyles_dev_local@127.0.0.1:54329/istyles_test';
process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'istyles-test-storage-'));
process.env.STORAGE_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.AI_PROVIDER = 'mock';
process.env.STUDIO_MODEL_ON_UPLOAD = 'off';
process.env.DRESS_HINTS_ON_UPLOAD = 'off'; // dress-rules.e2e-spec turns it on // studio.e2e-spec turns it on
process.env.JOB_CONCURRENCY = '0'; // tests drive the worker explicitly
process.env.AUTH_REGISTER_LIMIT_PER_MIN = '1000';
process.env.AUTH_LOGIN_LIMIT_PER_MIN = '1000';
process.env.COUPLE_LINK_LIMIT_PER_MIN = '1000';
