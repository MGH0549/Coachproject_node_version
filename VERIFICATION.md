# Local verification - 29 November 2026

`npm run verify` exited **0** using Node.js **26.13.0**, Prisma **7.10.1**, and a real Docker **MySQL 8.4.13** database named `coaching_test` on `127.0.0.1:3307`. The Node process used `TZ=Africa/Cairo`; MySQL server and adapter sessions used `+00:00`. The machine's installed Node version and existing `.env` were not changed.

- TypeScript (`tsc --noEmit`): passed.
- ESLint: passed.
- Unit/architecture tests: **14 suites, 82 tests passed**.
- Prisma generation and production TypeScript build: passed.
- Real MySQL integration tests: **3 suites, 33 tests passed** (24.391 seconds).
- Fresh initial migration deployment: passed; a subsequent TLS deployment reported no pending migrations.
- Database and all **20 tables**, including `_prisma_migrations`: `utf8mb4_unicode_ci`; database character set: `utf8mb4`.
- Server isolation remained the MySQL default **REPEATABLE-READ**. Runtime transactions do not override it. Only first-coach provisioning explicitly uses Serializable isolation to replace the PostgreSQL advisory lock.
- Strict TLS was exercised end to end with a test CA and a certificate valid for localhost/127.0.0.1. MySQL had `require_secure_transport=ON`, certificate verification remained enabled, and the adapter reported `TLS_AES_256_GCM_SHA384`. Both `db:deploy` and the complete verification run used the TLS URL.

The successful command sequence (PowerShell, with Node 26 first in PATH) was:

```powershell
$env:DATABASE_URL = 'mysql://root:integration-only@127.0.0.1:3307/coaching_test?sslaccept=strict&sslcert=D%3A%2Fprojects%2FCoachprojectv2%2F.tmp%2Fmysql-test-ca.pem'
$env:TEST_DATABASE_URL = $env:DATABASE_URL
$env:TZ = 'Africa/Cairo'
npm.cmd run db:deploy
npm.cmd run verify
```

The local test CA is an ignored, temporary verification artifact. Normal local setup uses Compose and the URL in `.env.example`; hosted deployments use their provider's CA as documented in README. Full local output is in `.tmp/mysql-verify.log`.

Coverage proves unchanged Arabic name round trips and mixed Arabic/Latin searches across client names, client email, exercises, training templates and diet templates. Arabic has no uppercase/lowercase distinction; mixed queries verify Arabic matching together with Latin case insensitivity. Decimal workout weights (`999.75`), fractional check-in weight and JSON measurements survive round trips. UTC timestamps retain milliseconds across Cairo midnight (`21:59:59.999Z` to `22:00:00.000Z` in winter); the existing strength API suite also covers summer and winter midnight and daily limits.

Concurrency tests race five refresh requests using one cookie: exactly one succeeds, four detect replay, and the successor is unusable. Repeated store tests race rotation/revocation and assert zero active descendants. Five competing access updates and training/diet choices permit one version winner. Coach locks racing client choices also permit one winner. Existing concurrent strength daily-cap tests pass on MySQL.

A real REPEATABLE READ race was reproduced separately in both original workout and strength paths: a transaction read the plan before waiting for the coach's row lock, retained the earlier snapshot, and inserted an alternative after the coach's lock committed. Both paths now lock the plan before their first consistent read. The seven MySQL storage tests passed again after restoring the fixed code. Refresh-family rotations and revocations also share a user-row lock to serialize descendant writes and family revocation. Reproduction output is in `.tmp/mysql-race-before.log` and `.tmp/mysql-strength-race-before.log`.

Every production raw SQL site was inspected. The health check's `SELECT 1` passes through HTTP integration tests. The PostgreSQL-only `pg_advisory_xact_lock` in coach provisioning was removed and replaced with Serializable predicate locking; no other production raw queries remain. Two real provisioning processes raced against a separately migrated empty `coaching_bootstrap_test` database: one succeeded, one refused, and exactly one Coach remained. One existing integration test assumed unordered meal options retained insertion order; it now finds the intended option explicitly, retaining its 500-calorie assertion.

Jest emits its existing experimental VM-modules warning. MariaDB server compatibility uses Prisma's MySQL provider and adapter but was not separately exercised; these results are from MySQL 8.4.13. Live Cloudinary/Resend, production deployment and load testing were outside this database migration and were not performed.
