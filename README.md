# Openfront Senior Care

The open-source alternative to PointClickCare.

Openfront Senior Care runs a senior home on one system: residents and census, care plans and assessments, medications, incidents, staffing, billing and resident trust accounts, the home's public website with tours and availability, and the family portal. Staff can also describe a job in plain words and have it built into a workflow from tested steps.

It covers skilled nursing and long-term care, assisted living and memory care. Hospice is planned as a later module.

Built on Next.js and KeystoneJS 6 with PostgreSQL.

## Status

What works today, from the dashboard and the public site:

- **Census.** Admit a resident to a bed or apartment, move rooms, start and end leave with a bed hold, discharge, record a death, notices and the residency agreement, the bed board, the signed-off midnight census and corrections to it (a signed-off day needs a second person). See [docs/phase-1.md](./docs/phase-1.md).
- **Sales.** Inquiries, referrals (accept with a bed hold, or decline), tours, the waitlist and admitting from any of them.
- **Clinical.** The chart, daily care (ADLs, behaviours, physician visits), scored assessments, orders, the medication record (scheduled and as-needed doses with follow-up), drug deliveries, destruction and the two-nurse controlled count, care plans, incidents and infection control. See [docs/phase-2.md](./docs/phase-2.md).
- **Billing.** Rates, daily charges worked out from the census, month close and statements, card and hand payments, payment plans, deposits, Medicaid patient liability and resident trust accounts. See [docs/phase-3.md](./docs/phase-3.md).
- **Medicare and claims.** MDS 3.0, PDPM with the FY2026 and FY2027 rates (a new year is loaded from the PDPM screen), the wage index, coverage and claims. See [docs/phase-4a.md](./docs/phase-4a.md) and [docs/phase-4b.md](./docs/phase-4b.md).
- **Workforce.** Schedules, credentials, staffing and PBJ.
- **Public website.** The community's pages, availability and tour booking.
- **Family portal.** Invite by link, access approved by a second staff member, two-step sign-in, statements and card payment.

Still without a dashboard screen (the server side exists): holding a place outside a referral, taking a place out of service, opening break-glass access, some clinical entries (immunisations, signing and amending notes, emergency-kit draws, creating a task by hand), receiving ancillary charges, and adding staff and job codes. [AGENTS.md](./AGENTS.md) says where each part lives and how to add a screen for one of these.

## License

MIT. See [LICENSE](./LICENSE).
