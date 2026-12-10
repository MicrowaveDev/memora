import 'dotenv/config';
import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';

const env = loadEnv();
const app = await buildApp(env);

try {
  await app.listen({ host: env.HOST ?? ((env.INTERVIEW_MODE || env.MATERIALS_MODE) ? '127.0.0.1' : '0.0.0.0'), port: env.PORT });
} catch (err) {
  if (env.MATERIALS_MODE) app.log.error('Materials service could not listen.');
  else app.log.error(err);
  process.exit(1);
}
