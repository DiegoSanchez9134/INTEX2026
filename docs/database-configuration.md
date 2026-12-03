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

The app does not connect to PostgreSQL automatically. If you do not have database credentials, omit the `DATABASE_*` settings and the local admin pages use fictional sample data. To work with a partner's database, request credentials through your team's approved secret-sharing method and add them to your private `.env.local` file.

On AWS, set the same variables in the runtime environment and provide the password through the deployment's secret management. Network routing, security groups and the database login must allow the app to connect. `/health/ready` executes `SELECT 1`; it confirms connectivity only, not the schema, permissions, or the health of every feature.

The supplied schema must already be installed. Apply SQL migrations deliberately in order to the target database after reviewing them and taking an appropriate backup. The app does not automatically run migrations or insert seed data. `migrations/001_case_insensitive_account_email.sql` adds a normalized email uniqueness index and stops if existing emails conflict.

Changing database settings alone does not enable production staff access. User Management still uses the loopback-only demonstration login and demo actor; the production workspace guard remains closed until verified authentication and authorization are implemented.
