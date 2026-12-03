# Inquiry management

The Get Involved form and Partner Inquiries directory use the same PostgreSQL database connection as the rest of the application. Local development requires `LOCAL_INQUIRIES=true` and the database environment settings. Apply `migrations/003_inquiry_type.sql`, `migrations/004_inquiry_notes_and_unresolved.sql`, `migrations/005_inquiry_outcome.sql`, and `migrations/006_unresolved_without_outcome.sql` after the original schema to retain the form's inquiry type. The migrations have already been applied to the local `srca` database in this workspace; they must also be applied to other environments, including RDS, before using these changes.

The database's `inquiry_status` is the source of truth: Unresolved and Contacted are active; Closed and Converted are past. The status selector chooses Unresolved or Contacted for active inquiries; Closed or a specific outcome moves the inquiry to past. Selecting an active status on a past inquiry reopens it. The chosen outcome is stored in `resolution_type`, separately from the submitter’s `inquiry_type`. Converted records without an outcome move to Unresolved; the database requires an outcome for converted inquiries. Deleting an inquiry permanently removes its inquiry, pillar selections, and support selections while leaving an audit event. Editing preserves descriptions on support selections that remain selected.

The public form reads its pillar choices from the database. With the local inquiry integration enabled, it saves submissions and their selections transactionally. Admins can also create, edit, view, change status and outcome, and delete records. The `npm run test:inquiries:db` command creates and removes a disposable loopback PostgreSQL database to test these flows.

## Anonymous public submissions

Only GET `/get-involved` and POST `/get-involved` or `/get-involved/inquiries` support anonymous deployed submissions. They use the existing `app.locals.db` pool, server validation, and transaction. The public path needs the original schema plus migrations 003 and 004; it does not require migrations 005/006. Staff workspaces and their local demo authentication remain unchanged. Local development with `LOCAL_INQUIRIES=true` still uses its local database and session CSRF token.

Before enabling the public flag, configure a rate limit at the load balancer (for example AWS WAF attached to the ALB). There is no shared application submission limiter. Apply one shared per-client submission budget to **POST on both aliases**, including case variations and optional trailing slashes; ignore query strings when matching. A case-insensitive path expression is `^/get-involved(/inquiries)?/?$`. Test `/GET-INVOLVED/?test=1` and `/GET-INVOLVED/INQUIRIES/` as well as the canonical paths. Origin validation is not an abuse limiter. AWS configuration is left to the deployment owner.

Set these Beanstalk environment properties after the limiter is ready:

```text
PUBLIC_INQUIRIES_ENABLED=true
PUBLIC_INQUIRY_ORIGIN=https://solomonrca.4-11.is404.net
```

The origin must be exactly a serialized HTTP(S) origin, with no trailing slash, path, query, fragment, or credentials. The browser's Origin must equal it exactly; only when Origin is absent may a valid Referer with the same parsed origin substitute. The incoming Host header is never trusted for this decision. Missing/invalid configuration or a missing/unavailable pool disables submissions. Unset the flag or set it to `false` to disable them again.

Retain the existing database configuration: `NODE_ENV=production`, `DATABASE_HOST=<Aurora endpoint>`, `DATABASE_PORT=5432`, `DATABASE_NAME=<existing database>`, `DATABASE_USER=<application role>`, `DATABASE_PASSWORD=<existing secret>`, and `DATABASE_SSL=verify`. The bundled RDS CA is the default; `DATABASE_SSL_CA_FILE` is needed only for a custom CA path. Keep `LOCAL_INQUIRIES` unset/false in production. No deployment, Aurora migration, or grant is performed by this change.

The application role needs schema USAGE, SELECT on `pillar`, INSERT on `inquiry`, `inquiry_pillar`, `inquiry_support`, and `audit_log`, SELECT on `inquiry.inquiry_id` for INSERT RETURNING, and USAGE on those tables' identity/serial sequences. Review any missing permissions with the database owner; public creation needs no UPDATE or DELETE permissions. Existing CMS reads retain their existing permissions and fall back to default page content if unavailable.

Browser smoke test after deployment: in a private window open the configured HTTPS origin's `/get-involved`, choose a pillar and support type, and submit with a unique email/message. Expect the thank-you page only after a committed save. Using your authorized Aurora SQL client, find that email in `inquiry` and verify exactly one new row, `inquiry_status='Unresolved'`, `source_page='/get-involved'`, its selections in `inquiry_pillar` and `inquiry_support`, and a `Created` entry in `audit_log` with the same inquiry ID and summary `Public inquiry submitted.` Opening `/admin/partner-inquiries` anonymously must still show workspace unavailable. Do not use the integration-test runner against Aurora: `npm run test:inquiries:db` creates and destroys a disposable loopback database only, and also checks rejection, rollback, local CSRF, and staff edit/delete behavior.
