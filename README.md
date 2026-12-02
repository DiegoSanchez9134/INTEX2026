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

When `NODE_ENV` is unset or `development`, the admin and field pages can be opened without signing in. Use the **Admin workspace** and **Field workspace** links in the public header, or visit `/admin` and `/field` directly. `/admin/donors` displays fictional spotlight data. The pages and development access are placeholders: no real accounts, permissions, or data storage are connected. The original separate `npm run preview:donors` and `/dev/donors` preview also remain available.

Development mode is unauthenticated and `npm start` may listen on network interfaces. Anyone who can reach the server or forwarded port can see the workspaces, so use fictional data and avoid publicly exposing a development server. With `NODE_ENV=production`, all admin, field and profile routes return 503, and the separate preview is unavailable. The central guard in `middleware/workspace-access.js` is the place to add real session and role checks before connecting private data or launching.

## Current phase

- Home, About, Get Involved, privacy and account utility pages are server-rendered. Navigation works without JavaScript.
- Admin and field pages are accessible without login in development; most remain skeletons. Production access is closed until secure authentication and authorization exist.
- No real data is stored or transmitted through forms. The inquiry, signup and login services are unavailable; the pages say so. There are no real impact figures or records.
- The island illustration and preliminary mark are placeholders, not approved client photos or final brand deliverables. Client photos embedded in the prototype require consent verification before public use.

## Next steps

Coordinate the PostgreSQL schema and ERD with the database team before creating migrations. Then implement real authentication, server-side role checks and persistent sessions, followed by inquiry/project/ledger/content workflows and the offline field queue. The Node dependencies include the existing `pg`, `knex`, and `express-session` packages, but this phase does not use them or connect to a database. No environment secrets, migrations, seeds, or test credentials are needed for the current phase. Do not deploy this foundation as a finished client site. See [requirements and decisions](docs/requirements.md) and [security and data](docs/security.md).

User Management currently contains the V10 layout and a non-submitting account form preview. Real account operations remain unavailable; see [User Management integration dependencies](docs/user-management-integration.md).
