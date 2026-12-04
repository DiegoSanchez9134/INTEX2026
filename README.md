# Solomon Rise & Care Association website

An initial Express/EJS foundation for the V13 public website, administration workspace, and mobile field workspace. It uses one Node application; the prototype and specification in the project root are reference material and are not served publicly.

## Run locally or in a Codespace

Use Node.js 20 or later:

```sh
npm install
npm start
```

Open `http://localhost:3000`, or forward port 3000 in a Codespace. `PORT` can be set by the hosting environment. `/health/live` reports whether the process is alive; `/health/ready` checks the configured PostgreSQL connection.

To enable database-backed Admin Projects and Statistics pages, configure `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_NAME`, `DATABASE_USER`, and `DATABASE_PASSWORD`. The CA certificate is read from `srca-rds-ca.pem`. Current reporting uses SBD; set `WORKSPACE_CURRENCY_CODE=SBD` for matching workspace totals. Without database settings the development pages use fictional sample data.

## Development workspace access

When `NODE_ENV` is unset or `development`, use the loopback-only demo login at `/login`, then open the Admin or Field workspace. `/dev/*` routes display fictional previews. Admin Projects and Statistics read PostgreSQL when configured and use fictional fixtures otherwise. Partner Inquiries and User Management have separate optional local database workflows described below.

The demo login does not verify a real account. Use fictional data and avoid exposing the development server. Production sign-in defaults to disabled; the separate preview is unavailable in production. See [production sign in deployment](docs/production-sign-in.md) for the email/password account setup, shared PostgreSQL sessions, HTTPS proxy settings, exact grants, and worker/reviewer smoke test.

## Current phase

- Home, About, Get Involved, privacy and account utility pages are server-rendered. Navigation works without JavaScript.
- Admin and field pages retain the local demo login in development. Production connects project management, User Management and account setup, profile updates, CMS publishing, inquiries, and field reporting to the verified account and shared database. See the [production connections guide](docs/production-connections.md) for the required manual migrations, grants, durable CMS media configuration, and optional account-scoped offline client.
- Production uses separate password credentials, PostgreSQL sessions and shared login throttling, and reloads active account permissions on every request. Do not expose a development server containing database credentials or real records.
- The Projects and Statistics queries read approved project budgets, expenses, active assignments, and approved field reports. Production enables only the audited project/report surfaces listed in the deployment guide; Statistics remains closed.
- The supplied `srca_mock_data.sql` seed is explicitly fictional and creates projects in several countries. Data shown from that seed is for route validation, not SRCA reporting.
- The schema does not link a project directly to an organization, so Admin Projects currently loads all project records. Do not use this read layer for multiple-tenant data until the schema defines project ownership and access control.
- The island illustration and preliminary mark are placeholders, not approved client photos or final brand deliverables. Client photos embedded in the prototype require consent verification before public use.

## Next steps

Review and apply the production authentication setup before exposing staff routes. Production project administration is read-only; remaining work includes browser account management, inquiry administration, ledger, content, and account-isolated offline field workflows. See [requirements and decisions](docs/requirements.md), [security and data](docs/security.md), and the current [production deployment guide](docs/production-sign-in.md).

For a local database connection, copy `.env.example` to `.env.local` and edit its values; `node index.js` loads it automatically in development. User Management supports local database accounts, role grants, access requests, and copyable password setup links; see [User Management integration](docs/user-management-integration.md) for the development adapter. Production setup and its separate credential table are documented in [production connections](docs/production-connections.md).


Partner Inquiries uses fictional in-memory examples until explicitly connected to a local PostgreSQL database. Configure the values in `.env.local` as described in [User Management integration](docs/user-management-integration.md), including `LOCAL_INQUIRIES=true`, before starting the server. The local demo login can then view and mark database inquiries complete; use fictional data only. The supplied seed puts its inquiries in the Past Inquiries tab because they are already `Converted`. The Get Involved form saves submissions to the local database when enabled. See [inquiry screening](docs/inquiry-screening.md) for the required migration, optional AI and email verification, and production limitations.

Local field report submission and Board review use the development adapter described in [field reporting](docs/field-reporting.md). Configure `LOCAL_USER_DIRECTORY=true` and `LOCAL_USER_ACTOR_ID` with an active fictional user. Production uses the verified identity from the separate [production sign-in flow](docs/production-sign-in.md), with current assignments, report permissions, ownership, and CSRF checks. Returned reports are revised in new rows and retain their historical originals. Enable the account-scoped production offline client with `FIELD_OFFLINE_ENABLED=true` only after applying the [production connection setup](docs/production-connections.md).

See [database configuration](docs/database-configuration.md) for local and RDS connection settings, TLS, and migrations.

