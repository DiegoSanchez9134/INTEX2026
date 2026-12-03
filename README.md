# Solomon Rise & Care Association website

An initial Express/EJS foundation for the V13 public website, administration workspace, and mobile field workspace. It uses one Node application; the prototype and specification in the project root are reference material and are not served publicly.

## Run locally or in a Codespace

Use Node.js 20 or later:

```sh
npm install
npm start
```

Open `http://localhost:3000`, or forward port 3000 in a Codespace. `PORT` can be set by the hosting environment. `/health/live` reports whether the process is alive; `/health/ready` checks the configured PostgreSQL connection.

To enable database-backed Admin Projects and Statistics pages, configure `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_NAME`, `DATABASE_USER`, and `DATABASE_PASSWORD`. The CA certificate is read from `srca-rds-ca.pem`. Set `WORKSPACE_CURRENCY_CODE` to the project's accounting currency and matching expense currency to include in totals; it defaults to `USD`, matching the supplied seed. Without database settings the pages use fictional sample data.

## Development workspace access

When `NODE_ENV` is unset or `development`, use the loopback-only demo login at `/login`, then open the Admin or Field workspace. `/dev/*` routes display fictional previews. Admin Projects and Statistics read PostgreSQL when configured and use fictional fixtures otherwise. Partner Inquiries and User Management have separate optional local database workflows described below.

The demo login does not verify a real account. Use fictional data and avoid exposing the development server. With `NODE_ENV=production`, all admin, field and profile routes return 503, and the separate preview is unavailable. The central guard in `middleware/workspace-access.js` is the place to add real session and role checks before connecting private data or launching.

## Current phase

- Home, About, Get Involved, privacy and account utility pages are server-rendered. Navigation works without JavaScript.
- Admin and field pages use a demo login in development; most remain skeletons. Production access is closed until secure authentication and authorization exist.
- Admin and field workspace routes remain closed in production until secure authentication and authorization exist. Do not expose a development server containing database credentials or real records.
- The Projects and Statistics routes read approved project budgets, expenses, active assignments, and approved field reports. Field report submissions and Board decisions can write to a loopback database only when the local feature is explicitly enabled; production write access awaits verified staff authentication.
- The supplied `srca_mock_data.sql` seed is explicitly fictional and creates projects in several countries. Data shown from that seed is for route validation, not SRCA reporting.
- The schema does not link a project directly to an organization, so Admin Projects currently loads all project records. Do not use this read layer for multiple-tenant data until the schema defines project ownership and access control.
- The island illustration and preliminary mark are placeholders, not approved client photos or final brand deliverables. Client photos embedded in the prototype require consent verification before public use.

## Next steps

Review the project queries against the supplied schema and seed data, verify the live database connection, then implement real authentication, server-side role checks and persistent sessions before exposing records. The project routes are read-only; remaining work includes inquiry, ledger, content, and offline field workflows. Do not deploy this foundation as a finished client site. See [requirements and decisions](docs/requirements.md) and [security and data](docs/security.md).

For a local database connection, copy `.env.example` to `.env.local` and edit its values; `node index.js` loads it automatically in development. User Management supports local database accounts, role grants, access requests, and copyable password setup links. These are development-only flows; see [User Management integration](docs/user-management-integration.md) for setup and limitations.


Partner Inquiries uses fictional in-memory examples until explicitly connected to a local PostgreSQL database. Configure the values in `.env.local` as described in [User Management integration](docs/user-management-integration.md), including `LOCAL_INQUIRIES=true`, before starting the server. The local demo login can then view and mark database inquiries complete; use fictional data only. The supplied seed puts its inquiries in the Past Inquiries tab because they are already `Converted`. The Get Involved form saves submissions to the local database when enabled. See [inquiry screening](docs/inquiry-screening.md) for the required migration, optional AI and email verification, and production limitations.

Field report submission and Board review use the loopback-only development database adapter described in [field reporting](docs/field-reporting.md). Configure `LOCAL_USER_DIRECTORY=true` and `LOCAL_USER_ACTOR_ID` with an active fictional user. Board review decisions also require the `Review reports` permission. A Board Member can approve a report or return it with a note; the worker can see the decision on the report detail page. Database-backed report actions remain unavailable outside the local development setup until verified staff authentication is implemented.

See [database configuration](docs/database-configuration.md) for local and RDS connection settings, TLS, and migrations.

