# AGENTS.md

NEVER build outbox/texting/email notification machinery, cron, worker services, or setInterval/setTimeout loops (including in `instrumentation.ts`). External events = Openfront Commerce webhooks (features/webhooks) only.

Time-based state (overdue compliance clocks, expired reservations, waitlist offers, tour holds, break-glass grants, the midnight census) is advanced idempotently on the request that touches it (`advanceTimedStates` in `features/keystone/lib/maintenance.ts`, called from the dashboard read helper, every domain command and the public storefront read) or by the staff "Refresh" button on Today. Reports are Export buttons; invites are copyable links.

## Where things live

- **Records (models):** `features/keystone/models/*.ts` (residents, places, billing, clinical, medications, mds, claims, trust, sales, workforce, platform). `schema.prisma` and `schema.graphql` are generated from them and committed.
- **Business rules (workflows):** `features/keystone/lib/` (census, corrections, approvals, sales, storefront, portal, `clinical/`), `billing/` (derive, period close, payments, Medicaid), `coverage/`, `mds/`, `pdpm/`, `trust/`, `claims/`. Each rule is a function `(uow, actor, input)`; it checks, writes through `uow.tx`, and records an audit event with `uow.audit`. Refusals are `DomainError` with a sentence a person can act on; the dashboard shows that sentence.
- **Commands (the only way the dashboard and agents change data):** `features/keystone/mutations/`. Census and sales are one GraphQL mutation each (`census.ts`, `frontOfHouse.ts`, registered in `index.ts`). Clinical and billing go through `clinicalCommand(op, input)` and `billingCommand(op, input)`: add an entry to the handler table in `clinical.ts` or `billing.ts` with its permissions, the community it belongs to and the rule it runs. Every command takes an idempotency key.
- **Permissions:** boolean `can…` fields on `Role` (`features/keystone/models/Role.ts`); people get a role per community through a staff assignment. Commands name the permissions they need; list reads are filtered in `models/listAccess.ts`. Screens hide buttons the role cannot use, and the server still checks.
- **Dashboard screens:** routes in `app/dashboard/(admin)/platform/<area>/page.tsx`, screens in `features/platform/<area>/screens/*.tsx` (server components that read with `q()` from `features/platform/lib/server.ts`). Menu entries are in `features/platform/lib/navigation.ts`.
- **Buttons and forms:** `features/platform/components/` — `ActionButton` (one click), `CommandForm` (census and sales commands; register the command's argument types in `OPS` in `features/platform/actions/commands.ts`), `ClinicalAction`, `BillingAction`. All of them call `runCommand`.
- **Public site and family portal:** `app/(storefront)/[community]/…`.
- **Payments:** Stripe, in `features/keystone/billing/payments.ts` and `portalPay.ts`. Amounts are whole cents (bigint) with a currency code on the record; never floats.
- **Setup data:** `features/keystone/seed/*.ts`, run from the onboarding card by `mutations/setup.ts`. Each is safe to run again.

## Add a feature

1. If it needs a new record or field, add it in `features/keystone/models/`, then `npm run migrate:gen` (see the migration skill) and commit the migration, `schema.prisma` and `schema.graphql`.
2. Write the rule in `features/keystone/lib/` or the matching folder as `(uow, actor, input)`, with a test next to it (`*.test.ts` for pure logic, `*.db.test.ts` when it needs the database).
3. Expose it as a command (see Commands above) and name the permissions.
4. Add the button or form to the screen with one of the four components. No new client code is needed for a plain form.
5. Do it on the live site signed in as the role that would use it.

A new Medicare fiscal year is data, not code: add a release to `PDPM_RELEASES` in `features/keystone/pdpm/tables.ts` (the test in `pdpm/releases.test.ts` checks the rates against the CMS case-mix tables), deploy, then press "Load CMS rates" and "Set the wage index" on the PDPM screen. Existing rate rows are never edited.

## Run and check

- `npm run dev` needs `DATABASE_URL` and `SESSION_SECRET`. `npm run migrate` applies migrations; the live deployment runs it on start.
- `npm run typecheck`, `npx vitest run --exclude '**/*.db.test.ts'` (fast), `npm test` (all; database tests need `SC_TEST_DATABASE_URL` ending in `?schema=vitest`, see `tests/helpers/db.ts`).
- Do not commit `.keystone/`.
- Live is Railway (project `openfront-senior-care`); a push to `main` deploys.
