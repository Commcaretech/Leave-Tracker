# Staff Leave and Out-of-Office Tracker

An internal scheduling tool for seeing who is on-site, on leave, working remotely or away on official duties. The tracker includes a dashboard, four calendar views, a staff availability grid, personal and team records, and administration. Valid entries appear after saving. There is no approval queue.

## Requirements and stack

- Node.js 22 or 24, npm, and PostgreSQL 15 or later (a Neon database works in Codespaces and on Vercel)
- Next.js App Router, React, TypeScript, Tailwind CSS, shadcn/ui-style Radix primitives, Lucide and FullCalendar
- PostgreSQL via node-postgres and Kysely. Better Auth manages credential hashing and sessions.
- Chromium is only needed to run the Playwright browser tests.

## Run in GitHub Codespaces or locally

1. Create an empty Neon database. In the project dashboard, open **Connect** and copy the pooled connection string for the database and role you intend to use. Copy the direct connection string as well if you want to run migrations outside the pooler.
2. Run the following from the repository root.

   ```sh
   npm ci
   cp .env.example .env.local
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

   In PowerShell, use `Copy-Item .env.example .env.local`. If PowerShell blocks npm's script wrapper, use `npm.cmd`. Run the random-secret command twice and put each generated value in its own variable.

3. Fill in `.env.local`. Preserve the TLS query options supplied by Neon. Use separate test and deployment databases or branches.

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Runtime PostgreSQL connection string. Use the pooled Neon host on Vercel. |
   | `DATABASE_URL_UNPOOLED` | Optional direct URL for migration. The migrator falls back to `DATABASE_URL`. |
   | `BETTER_AUTH_URL` | Exact browser origin, including scheme and port where applicable, with no subpath. Local default is `http://localhost:3000`. For Codespaces, use the HTTPS URL shown for port 3000 in the **Ports** panel and keep the port private. |
   | `BETTER_AUTH_SECRET` | Independent random server secret, at least 32 characters. Changing it invalidates existing authentication cookies. |
   | `INITIAL_SETUP_SECRET` | Second independent random secret, at least 32 characters. Required only for the initial administrator. |

4. Run the schema migration and start Next.js.

   ```sh
   npm run db:migrate
   npm run dev
   ```

   The migration runner applies checked-in SQL in order, records applied filenames and rolls back on failure. The first file is `migrations/001_initial.sql`. It creates the schema, an editable Main Centre and General team, and the default leave categories.

5. Open `/setup` at the configured origin. Enter the administrator's name, email, new password (at least 12 characters), password confirmation and the value of `INITIAL_SETUP_SECRET`. Sign in from `/login`. Setup closes after the transaction commits. You may remove `INITIAL_SETUP_SECRET` from the runtime environment after confirming sign-in.

## Set up the organisation

- In **Settings → Organisation**, rename the Main Centre and General team or add centres and teams. Teams containing staff must keep their centre until the staff are reassigned. Profiles can be deactivated while retaining their records.
- In **Staff Management**, use **Add Staff** for each person, with or without a login. Profiles inherit organisation working hours and weekdays unless a custom schedule is selected.
- In **User Management**, create a login and optionally link the staff profile. Managers require one or more team assignments. Copy the one-time activation link and share it privately with the intended account holder. The token is stored as a hash, expires after 24 hours, and can be redeemed once. Use **Reset access** to issue a replacement link. Redemption invalidates the account's sessions. Disabling an account invalidates its sessions immediately.
- In **Settings → Calendar**, set the default view, time zone, date format and work schedule. Add organisation-wide or centre-specific holidays. Public holidays are entered by administrators.
- In **Settings → Leave categories**, configure names, codes, colours, and classifications. Sensitive leave categories display as **On Leave** for people without permission to see the category. Keep sensitive information in the optional private remarks field.
- In **Settings → Staffing rules**, set minimum on-site staffing, maximum simultaneous absences, and an away-percentage warning per team. Warnings appear by team and shift and never block valid entries.

| Role | Scheduling access | Management access |
| --- | --- | --- |
| Administrator | All shared and personal records, including private remarks | All staff, accounts, organisation settings, exports and audit |
| Manager | Shared schedule and leave editing and private remarks within assigned teams | Assigned staff profiles and team-filtered exports |
| Staff | Shared schedule and own personal leave if linked to a profile | Own account password and personal history |
| Viewer | Shared scheduling information | Read-only |

A leave entry cannot overlap another entry for the same person. AM and PM meet at 13:00 local clock time, so adjacent entries are allowed. Dashboard counts can overlap when a person is on leave for one shift and remote for another. The on-site card counts people who are on-site throughout their scheduled hours. Availability totals count each person once per shift, and treat any overlapping absence as unavailable for that shift. Full days are stored as PostgreSQL dates, and audit timestamps are stored as instants and displayed in UTC. Historical records use the current team, category and working schedule for display and calculations.

## Deploy on Vercel

1. Import this repository as a Next.js project and select Node.js 22 or 24. Use the default install and build commands.
2. Set the Production variables from the table. Set `BETTER_AUTH_URL` to the exact public HTTPS origin or custom domain users will open. For Preview deployments, use a separate database and configure a stable preview origin before attempting sign-in.
3. From a trusted workstation or a controlled CI migration job, point `DATABASE_URL_UNPOOLED` at the production database and run `npm run db:migrate`. Keep migrations separate from preview builds.
4. Deploy, open `/setup`, and create the administrator. Sign in, add a real staff profile without a login, and confirm that a sample operational entry persists after signing out and back in. Use the team and account settings to grant access to other staff.

## Tests and demonstration data

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

For the end-to-end suite, create a **fresh disposable** PostgreSQL database whose name ends in `_e2e`. Set `TEST_DATABASE_URL` to its connection string. Set `DATABASE_URL` to the same string and leave `DATABASE_URL_UNPOOLED` unset while migrating. Set disposable `BETTER_AUTH_SECRET` and `INITIAL_SETUP_SECRET` values (at least 32 characters each). The suite starts the production build on port 3319 and expects no existing administrator. Use a new disposable database for each run.

```sh
npm run db:migrate
npx playwright install chromium
npm run test:e2e
```

For a manual demonstration, create and migrate a separate database whose name contains `demo`, point the app at it and complete administrator setup. Set `DEMO_DATABASE_URL` to that database only, then run `npm run db:seed -- --demo`. This creates 12 fictional profiles across two teams with annual leave, medical leave, remote work, training, meetings, full days, half days and overlapping team absences. The seed is idempotent and does not create login credentials.

## Backups, recovery and troubleshooting

- Use Neon restore points or branches if available to your project. For a portable backup, use an appropriately versioned `pg_dump` client and the direct connection string. Set `PGHOST`, `PGDATABASE`, `PGUSER` and TLS parameters, and supply the password through the protected PostgreSQL passfile or a secure prompt. Run `pg_dump --format=custom --file=leave-tracker.dump`. Store the encrypted backup with restricted access because it contains staff records and credentials.
- Restore to a separate database with `pg_restore --exit-on-error --no-owner --dbname=restored_database leave-tracker.dump`. Verify migrations, record counts, account access and calendar dates before switching the application to the restored database. Revoke restored sessions and outstanding access links before reopening access if the backup was taken before those sessions and links were revoked.
- To recover from a forgotten password, use another administrator's one-time reset link. If all administrators lose access, the database owner should restore a verified backup into a separate database or follow their organisation's approved database-owner recovery procedure. Keep the setup marker intact. The public setup route is not a recovery mechanism.
- If `/login` reports a database error, confirm that the runtime URL points to the migrated database, that the database is reachable and that TLS options match the host.
- If sign-in reports an origin error or repeatedly returns to login, use the exact `BETTER_AUTH_URL`, including its scheme. Codespaces forwarded ports use HTTPS. Clear stale cookies after changing the origin or auth secret.
- If a person cannot add leave, check their linked active profile, account role, and any manager team assignments. For a deactivated category, choose an active category when editing.
- If a large export exceeds the record limit, narrow the date range. CSV exports contain up to 10,000 matching records and omit private reasons.

## Developer handover

| Path | Responsibility |
| --- | --- |
| `src/app/` | App Router pages, login, setup, activation, auth and tracker endpoints |
| `src/components/` | Workspace, forms, calendar, availability grid, settings and shared UI |
| `src/lib/domain.ts` | Date-only arithmetic, validation, staffing and permissions |
| `src/server/` | Database connection, server permissions, authentication, reads, mutations and audit |
| `migrations/` | Append-only PostgreSQL migrations |
| `scripts/` | Migration runner and optional demo seed |
| `tests/` | Domain tests and PostgreSQL-backed Playwright workflow |

Changes to leave, accounts and organisation data run in transactions. A PostgreSQL transaction lock serializes these mutations, including the first-admin and overlap guards across app instances. Keep new write paths inside that transaction boundary. Update the migration rather than editing production tables manually. Run all checks against a disposable database before rolling out schema or authentication changes.

The tracker does not include leave balances, approvals, scheduled integrations or bulk staff CSV import. Accounts use administrator-assisted links without a mail service.

Official integration references: [Better Auth PostgreSQL](https://better-auth.com/docs/adapters/postgresql), [Neon Node.js](https://neon.com/docs/guides/node), [Next.js installation](https://nextjs.org/docs/app/getting-started/installation).
