# Solomon Rise & Care Association website

An initial Express/EJS foundation for the V13 public website, administration workspace, and mobile field workspace. It uses one Node application; the prototype and specification in the project root are reference material and are not served publicly.

## Run locally or in a Codespace

Use Node.js 20 or later:

```sh
npm install
npm start
```

Open `http://localhost:3000`, or forward port 3000 in a Codespace. `PORT` can be set by the hosting environment. Run `npm test` for the route and template checks. `/health/live` reports whether the process is alive; `/health/ready` returns 503 until a database is configured and readiness checking is implemented.

## Development workspace access

When `NODE_ENV` is unset or `development`, the admin and field pages are available through the loopback-only demo login. Visit `/login` to sign in. `/admin/partner-inquiries` displays a fictional inquiry preview by default. Most pages and development access are placeholders. The user and inquiry directories can optionally use a local demonstration database as described below.

The demo login does not verify a real account. Use fictional data and avoid exposing the development server. With `NODE_ENV=production`, all admin, field and profile routes return 503, and the separate preview is unavailable. The central guard in `middleware/workspace-access.js` is the place to add real session and role checks before connecting private data or launching.

## Current phase

- Home, About, Get Involved, privacy and account utility pages are server-rendered. Navigation works without JavaScript.
- Admin and field pages use a demo login in development; most remain skeletons. Production access is closed until secure authentication and authorization exist.
- The optional local user directory can create and edit account records, assign roles, and change statuses. Partner Inquiries can read and complete inquiries in a local demonstration database. The public inquiry and signup forms remain previews, and the login is a demo. There are no real impact figures or records.
- The island illustration and preliminary mark are placeholders, not approved client photos or final brand deliverables. Client photos embedded in the prototype require consent verification before public use.

## Next steps

Coordinate the PostgreSQL schema and ERD with the database team before creating migrations. Then implement real authentication, server-side role checks and persistent sessions, followed by inquiry/project/ledger/content workflows and the offline field queue. The Node dependencies include `pg`, `knex`, and `express-session`. The optional user directory uses an existing local database and does not apply migrations or seeds. Do not deploy this foundation as a finished client site. See [requirements and decisions](docs/requirements.md) and [security and data](docs/security.md).

For a local database connection, copy `.env.example` to `.env.local` and edit its values; `node index.js` loads it automatically in development. User Management can manage PostgreSQL account records in local development. Invitations and real sign-in are not implemented; see [User Management integration](docs/user-management-integration.md) for setup and limitations.


Partner Inquiries uses fictional in-memory examples until explicitly connected to a local PostgreSQL database. Configure the values in `.env.local` as described in [User Management integration](docs/user-management-integration.md), including `LOCAL_INQUIRIES=true`, before starting the server. The local demo login can then view and mark database inquiries complete; use fictional data only. The supplied seed puts its inquiries in the Past Inquiries tab because they are already `Converted`. The Get Involved form does not yet save submissions.

See [database configuration](docs/database-configuration.md) for local and RDS connection settings, TLS, and migrations.
