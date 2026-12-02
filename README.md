# Solomon Rise & Care Association website

An initial Express/EJS foundation for the V13 public website, administration workspace, and mobile field workspace. It uses one Node application; the prototype and specification in the project root are reference material and are not served publicly.

## Run locally or in a Codespace

Use Node.js 20 or later:

```sh
npm install
npm start
```

Open `http://localhost:3000`, or forward port 3000 in a Codespace. `PORT` can be set by the hosting environment. Run `npm test` for the route and template checks. `/health/live` reports whether the process is alive; `/health/ready` returns 503 until a database is configured and readiness checking is implemented.

## Preview the Donor Page

The organizational donor spotlight design can be reviewed with fictional profiles and records before accounts and the ledger exist:

```sh
npm run preview:donors
```

Open `http://127.0.0.1:3001/dev/donors`. This command binds to the local machine, uses no database, and refuses to run when `NODE_ENV=production`. Do not put real personal or financial data in the preview. The normal `/admin/donors` route remains closed until secure staff authorization and a database-backed implementation are ready. In a remote Codespace, use its port-forwarding controls only if appropriate for the environment; the preview is not authenticated.

## Current phase

- Home, About, Get Involved, privacy and account utility pages are server-rendered. Navigation works without JavaScript.
- Admin and field routes, layouts and page templates follow the V13 page contract, but their routes deliberately return 503 until secure authentication and authorization exist. The opt-in donor preview is a separate read-only screen with fictional data; it is not a login or access bypass.
- No real data is stored or transmitted through forms. The inquiry, signup and login services are unavailable; the pages say so. There are no real impact figures or records.
- The island illustration and preliminary mark are placeholders, not approved client photos or final brand deliverables. Client photos embedded in the prototype require consent verification before public use.

## Next steps

Coordinate the PostgreSQL schema and ERD with the database team before creating migrations. Then implement real authentication, server-side role checks and persistent sessions, followed by inquiry/project/ledger/content workflows and the offline field queue. The Node dependencies include the existing `pg`, `knex`, and `express-session` packages, but this phase does not use them or connect to a database. No environment secrets, migrations, seeds, or test credentials are needed for the current phase. Do not deploy this foundation as a finished client site. See [requirements and decisions](docs/requirements.md) and [security and data](docs/security.md).
