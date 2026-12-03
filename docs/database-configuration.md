# Database configuration

The application creates one configured PostgreSQL pool. User Management uses the same parameterized queries and transactional rules with either local PostgreSQL or RDS; its production authentication adapter still needs to be connected. Configure the database with environment variables; no query changes are needed to switch hosts.

| Variable | Purpose |
| --- | --- |
| `DATABASE_HOST` | PostgreSQL hostname, such as `127.0.0.1` locally or an RDS endpoint. |
| `DATABASE_PORT` | PostgreSQL port; defaults to `5432`. |
| `DATABASE_NAME` | Database name, for example `srca`. |
| `DATABASE_USER` | Database login. |
| `DATABASE_PASSWORD` | Database password, when required. Supply it through deployment secrets rather than source control. |
| `DATABASE_SSL` | `auto` (default), `verify`, or `disable`. `auto` verifies TLS for remote hosts and in production; it disables TLS only for loopback development. `disable` is rejected for remote or production connections. |
| `DATABASE_SSL_CA_FILE` | Optional absolute path to a trusted CA bundle. When omitted, the checked-in RDS CA bundle is used for verified connections. Confirm the bundle matches the RDS server certificate. |

For local use, copy `.env.example` to `.env.local`, update its settings, and run `node index.js`. That file is ignored by Git and loaded only in development, not in production or Node's test runner. Explicit environment variables override it. Never commit real credentials.

### Local User Management and Reporting setup

Each developer needs their own `.env.local` in the project root; a teammate's Git-ignored file is not shared when pulling the code. Copy the example and replace the database name, PostgreSQL user, and password with the credentials for the same local database where you ran the SQL update. If your PostgreSQL user does not require a password, leave `DATABASE_PASSWORD` empty. Keep `DATABASE_HOST` set to `127.0.0.1`, `localhost`, or `::1`, and set `LOCAL_USER_DIRECTORY=true`. The demo adapter only works in development with a loopback database host; a remote database host alone does not enable these features.

Set `LOCAL_USER_ACTOR_ID` to the ID of an existing fictional account in that database. To find one, run this in the database query tool:

```sql
SELECT user_id, first_name, last_name, account_status
FROM public.user_account
WHERE account_status = 'Active' AND removed_at IS NULL
ORDER BY user_id;
```

Choose an ID from the results; do not assume it is the same across databases. After saving `.env.local`, stop and restart `npm start`. Open `http://localhost:3000/health/ready`: `{"status":"ok"}` confirms the app can connect, but does not verify the schema or the actor. If it is not ready, check the database name, credentials, port and PostgreSQL server, as well as the terminal output. Variables already set in the shell take precedence over `.env.local`.

If User Management says the directory is unavailable, check that the directory flag is exactly `true`, the host is loopback, and the app was restarted in development. If Reporting says the database and demo actor are not configured, also check the actor ID. If the directory instead reports a database or schema error, or Reporting reports that the reporting schema is unavailable, check the terminal error and confirm the update in `docs/team-database-update.sql` completed successfully against the same database. A successful readiness check alone does not establish this. Reporting lists projects with a published form, so an empty project list also requires checking the database's project and form data.

The app does not connect to PostgreSQL automatically. If you do not have database credentials, omit the `DATABASE_*` settings and the local admin pages use fictional sample data. To work with a partner's database, request credentials through your team's approved secret-sharing method and add them to your private `.env.local` file.

Database-backed project creation records its creator. Sign in with an active database-backed administrator account, or, for localhost development using the demo login, set `LOCAL_PROJECT_ACTOR_ID` to an active administrator's `user_id` in `.env.local`. Never use a field worker's ID. Apply `migrations/013_allow_planning_project_drafts.sql` to the database before using name-only Planning drafts; it allows a draft to be saved before its pillar is chosen.

On AWS, set the same variables in the runtime environment and provide the password through the deployment's secret management. Network routing, security groups and the database login must allow the app to connect. `/health/ready` executes `SELECT 1`; it confirms connectivity only, not the schema, permissions, or the health of every feature.

The supplied schema must already be installed. Apply SQL migrations deliberately in order to the target database after reviewing them and taking an appropriate backup. The app does not automatically run migrations or insert seed data. `migrations/001_case_insensitive_account_email.sql` adds a normalized email uniqueness index and stops if existing emails conflict.

Changing database settings alone does not enable production staff access. User Management still uses the loopback-only demonstration login and demo actor; the production workspace guard remains closed until verified authentication and authorization are implemented.
