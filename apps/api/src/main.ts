import 'dotenv/config';
import { createApp } from './bootstrap.js';
import { env } from './config/env.js';

const app = await createApp();
await app.listen(env().PORT, env().HOST);
console.log(`I Styles API on http://${env().HOST}:${env().PORT} (docs: /docs)`);
