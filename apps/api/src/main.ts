// .env files are a development convenience only (dotenv is a dev dependency); production reads the real environment.
if (process.env.NODE_ENV !== 'production') await import('dotenv/config');
const { createApp } = await import('./bootstrap.js');
const { env } = await import('./config/env.js');

const app = await createApp();
await app.listen(env().PORT, env().HOST);
console.log(`I Styles API on http://${env().HOST}:${env().PORT} (docs: /docs)`);
