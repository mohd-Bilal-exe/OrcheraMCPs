# Local development

Install Node.js 24 LTS, the pnpm version declared in package.json, and Docker with Compose v2. Run `pnpm install --frozen-lockfile`. Copy the root .env.example to .env and supply a developer-generated PostgreSQL password before starting Compose.

Run `pnpm dev` for infrastructure, frontend and both planes. The frontend defaults to http://127.0.0.1:3000, control liveness to http://127.0.0.1:3001/health/live, and execution liveness to http://127.0.0.1:3002/health/live.

Export DATABASE_URL and REDIS_URL in the shell before `pnpm test:integration`. The local database uses user and database name orchera on port 5432, and Redis runs on port 6379. Percent-encode special characters in the database password when constructing the connection URL. The Prisma datasource is configured for future migrations. There are no domain models or migrations in Phase 0.
