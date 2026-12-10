# Materials library

Memora has a dedicated materials mode for a single owner library. The CLI manages source documents. The website signs readers in and filters committed blocks by keyword. Select checkboxes and apply the filters to show blocks matching any selection. A separate bearer token is available for retrieval clients.

## Isolated local instance

Use Node and the project lockfile. Configure a separate PostgreSQL database with pgvector, a loopback host and a dedicated port such as 3317. Keep the database URL explicit when migrating or testing. The existing interview service can continue on its own port and database.

```sh
pnpm install --frozen-lockfile
DATABASE_URL="$MATERIALS_DATABASE_URL" pnpm prisma:generate
DATABASE_URL="$MATERIALS_DATABASE_URL" pnpm prisma:deploy
pnpm build
DOTENV_CONFIG_PATH=.env.materials node dist/server.js
```

Use a private, git-ignored path for settings. The explicit dotenv path keeps the existing local service configuration separate. Set `DATABASE_URL`, `HOST=127.0.0.1`, `PORT=3317`, `MATERIALS_MODE=true` and `INTERVIEW_MODE=false` in that file. Set independently generated tokens for `MATERIALS_MANAGEMENT_TOKEN` and `MATERIALS_SEARCH_TOKEN`. Use `node -p "require('crypto').randomBytes(32).toString('base64url')"` once per token.

Set `MATERIALS_ORIGIN=http://127.0.0.1:3317`, `MATERIALS_VIEWER_PASSWORD` and a fresh 32-byte hex `MATERIALS_SESSION_SECRET` to enable the website. Keep the origin exact, without a trailing slash. The viewer session expires after eight hours. The single-process login limiter allows eight failed attempts per minute. Sign-out clears the browser cookie. Set the public HTTPS origin when the server and domain are approved.

`EMBEDDING_MODEL` pins the index model and the database expects 1536 dimensions. For checks without provider spend, use the test suite on a disposable database. It supplies its own fake provider and exercises ingestion and retrieval. Real imports require an approved provider configuration. Real search additionally requires a `MATERIALS_MIN_SIMILARITY` cutoff calibrated on the intended corpus. A changed index fingerprint requires a separately staged reimport and calibration.

## CLI

Set `MEMORA_URL` to the origin and `MEMORA_TOKEN` to the management token in a private env file. Process env overrides the file. The CLI accepts loopback HTTP for development and HTTPS for remote use.

```sh
node dist/cli.js --help
node dist/cli.js --env-file .env.materials-cli materials list
node dist/cli.js --env-file .env.materials-cli materials get sample
node dist/cli.js --env-file .env.materials-cli materials put sample.json --if-revision 0
node dist/cli.js --env-file .env.materials-cli search "How did you handle the outage?"
```

Save the `document` value from `get` before editing and pass the returned `revision` to `put` or `remove`. For an unknown outcome after a lost reply, read the current revision or retry the same canonical payload. A conflicting revision needs a fresh read and an explicit edit. Each block has its own keyword list. Create a project with `type: "project"` or Q&A with `type: "questions_answers"`.

See the [implementation plan](materials-library-plan.md) for API contracts and the [progress log](materials-library-progress.md) for completed checks and release prerequisites.

## Container deployment

`compose.materials.yml` starts Memora and a dedicated PostgreSQL 17/pgvector instance. PostgreSQL is reachable only inside the Compose network. The Memora port binds to loopback. Run this stack with its own Compose project and a private environment file. For the database password use a random hex value so that no URL encoding is needed.

```sh
docker compose -p memora-materials --env-file PRIVATE_ENV -f compose.materials.yml up -d --build
```

Set the token and viewer variables above, plus `POSTGRES_PASSWORD`. For an SSH-tunnel-only stage, set `MEMORA_NODE_ENV=development` and `MATERIALS_ORIGIN=http://127.0.0.1:3318`. Once an HTTPS origin is available, use `MEMORA_NODE_ENV=production` and proxy TLS traffic to the loopback port. Avoid logging queries, Authorization, cookies and request bodies at the proxy. Leave `EMBEDDING_API_KEY` and `MATERIALS_MIN_SIMILARITY` empty until paid import and calibration are approved.
