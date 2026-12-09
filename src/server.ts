import 'dotenv/config';
import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';

const env = loadEnv();
const app = await buildApp(env);

try {
  await app.listen({ host: env.HOST ?? (env.INTERVIEW_MODE ? '127.0.0.1' : '0.0.0.0'), port: env.PORT });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
