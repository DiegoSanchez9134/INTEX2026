# Solomon Rise & Care Association website

An Express and EJS website for SRCA's public pages, administration workspace, and field workspace. The app serves both the site and staff workspaces from one Node.js process. Files in the repository root that are prototypes or project references are not served as public pages.

## Start the site locally

Use Node.js 20 or later. From the project folder:

```sh
npm install
npm start
```

Open <http://localhost:3000>. The server uses port `3000` by default; set `PORT` to use another port. Keep the terminal running while using the site. `GET /health/live` checks that the process is running. `GET /health/ready` checks the PostgreSQL connection and returns not ready when no database is configured.

### Preview without PostgreSQL

You can run the public pages and fictional workspace previews without database credentials. On the same computer, open `/login` and use the local demo account:

| Email | Password |
| --- | --- |
| `test@test.com` | `test123456789` |

This account is only a development preview. It does not authenticate a real SRCA user. The demo sign-in is restricted to loopback connections; do not expose this development server to other devices or the internet. Sample content and actions may be fictional or temporary.

### Connect a local PostgreSQL database

The app connects only when database settings are provided. Copy `.env.example` to `.env.local`, then set your own database values:

```text
DATABASE_HOST=127.0.0.1
DATABASE_PORT=5432
DATABASE_NAME=your_database_name
DATABASE_USER=your_postgres_user
DATABASE_PASSWORD=your_postgres_password
```

`.env.local` is private, loaded automatically in development, and must not be committed. A teammate's local database credentials are not shared by Git. Ask the database owner for access through your team's approved secret-sharing method. The database schema and any required migrations must already be installed; the app does not run migrations or seed data on startup.

Some local database workflows require explicit development flags. For example, `LOCAL_USER_DIRECTORY=true` plus `LOCAL_USER_ACTOR_ID` enables the local User Management and reporting adapter, while `LOCAL_INQUIRIES=true` enables database-backed Partner Inquiries. These adapters require a loopback PostgreSQL host and a matching schema. See [database configuration](docs/database-configuration.md), [User Management integration](docs/user-management-integration.md), [field reporting](docs/field-reporting.md), and [inquiry management](docs/inquiry-management.md).

## What's in the app

- Public Home, About, Get Involved, and Privacy pages.
- Admin projects: create and edit projects, save Planning drafts, manage project status and teams, and review project details.
- Admin Statistics and project reporting summaries.
- Report Reviews: review submitted field reports, approve or return reports with a note, and approve reports in bulk. Approved reports appear in project history and feed the related reporting summaries.
- Partner Inquiries: review submissions, update their status and notes, and use email links to follow up.
- Edit Page: update supported public page content, including Privacy.
- Field Workspace: view assigned work and submit or manage field reports. Offline capture is available in the development preview; production offline behavior is controlled by deployment configuration.
- User Management and profile/account setup, subject to the local or production authentication mode.

The available data and actions depend on whether the app is using fictional development data, a configured local database, or a production deployment. A page rendering successfully does not mean its data is connected to the team's shared database.

## Production deployment

Production requires a configured PostgreSQL database, verified sign-in, HTTPS/proxy settings, database migrations and grants, and—in applicable workflows—AWS media configuration. The app does not apply migrations, create accounts, or configure AWS resources automatically. Production access is permission-controlled; do not use local demo flags or demo credentials in production.

Read [production sign-in](docs/production-sign-in.md) for authentication setup. For the current production route coverage, follow-up migrations, database grants, media setup, and offline configuration, use the newer [production connections guide](docs/production-connections.md); where its route coverage differs from the earlier sign-in guide, the connections guide is the current reference. [Elastic Beanstalk notes](docs/elastic-beanstalk.md) cover deployment packaging. Never commit `.env.local`, passwords, API keys, or private signing keys.

## Useful endpoints and commands

- `GET /health/live` — process liveness; does not check PostgreSQL.
- `GET /health/ready` — PostgreSQL connectivity check; does not verify every table, permission, or feature.
- `npm start` — start the application.
- `npm test` — run the automated test suite. Database integration scripts are separate and require a disposable local PostgreSQL database; do not point them at a shared or production database.

For data model and project requirements, see [requirements and decisions](docs/requirements.md). For security notes, see [security and data](docs/security.md).
