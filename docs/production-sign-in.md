# SRCA production sign in deployment

The follow-up [production connections guide](production-connections.md) supersedes this guide's former restrictions on project mutations, CMS, browser profile changes, account setup, and offline reporting. Apply its migrations and follow-up grants after the authentication setup below. In particular, the runtime role now needs narrowly scoped credential INSERT/UPDATE privileges for the approved setup/profile operations; the original read-only credential grants alone are insufficient.

Production sign-in uses SRCA email/password accounts in Aurora database `srca`, shared PostgreSQL sessions, and current database permissions. Cognito is not involved. Deploy with authentication disabled until the schema, grants, accounts, HTTPS proxy path, and environment values below are ready. These are operator instructions; the app never runs migrations or provisions accounts on startup.

## Database migration and grant order

Use a schema-owner connection to `srca`, with certificate verification and an interactive database password prompt or approved secret injection. The runtime role `srca_app` must not own the new tables or inherit the schema-owner role.

1. Confirm the original SRCA schema and reporting migrations 007–012 are installed. The photo migrations 014 and 015, and `015_financial_field_reports.sql`, are already applied to Aurora; leave them in place. Do not run a seed, demo reset, or combined historical update script.
2. Verify the roles/permissions from [016_role_permissions.sql](../migrations/016_role_permissions.sql). Apply that file only if they have not been installed, after reviewing its replacement of legacy role grants. Preserve any intentionally customized role policy. Required permissions are `Access admin workspace`, `Manage assignments`, `Review reports`, `Submit field reports`, `Edit own drafts`, and `View assigned projects`.
3. Apply [018_production_auth.sql](../migrations/018_production_auth.sql). It creates `account_password`, `auth_session`, and `auth_login_limit`, adds the missing removal marker if necessary, enforces normalized email uniqueness, and adds a dedicated `Report Reviewer` role with only admin-workspace access and report review. If email uniqueness fails, resolve the conflicting existing accounts deliberately before retrying. Migration 017 and the local credential table are not required for production authentication.
4. Apply the exact runtime grants in [production-auth-grants.sql](../db/production-auth-grants.sql). `srca_app` gets SELECT on production credentials and account/role/permission reads; it gets SELECT/INSERT/UPDATE/DELETE on the two auth state tables. It cannot create or change password hashes. The new tables have no sequences.
5. Retain existing grants for the working project/report/photo/financial workflows. Authentication grants do not replace those grants. The operator provisioning account separately needs permission to create accounts, credentials, role memberships, assignments, and audit entries. Do not grant these credential-write permissions to `srca_app`.

For example, run each reviewed SQL file with `psql -v ON_ERROR_STOP=1 -W -f <file>` using a connection configured for `dbname=srca`, the schema-owner login, the Aurora writer endpoint, and `sslmode=verify-full` with the RDS CA. No migration or grant has been applied to Aurora by this code change.

## Beanstalk environment values

Use the same values on every instance in the us-east-2 environment. The application expects resolved secret values, never a secret ARN as `SESSION_SECRET` or `DATABASE_PASSWORD`.

| Variable | Value and source |
| --- | --- |
| `NODE_ENV` | `production` |
| `AUTH_ENABLED` | `true` after the setup below; omit or use `false` to close production sign-in and workspaces |
| `AUTH_ORIGIN` | `https://solomonrca.4-11.is404.net`, or the actual canonical HTTPS site origin; no trailing slash or path |
| `AUTH_TRUSTED_PROXY_CIDRS` | Comma-separated **IPv4 CIDRs of the ALB subnets**, from the ALB/VPC configuration. Example shape: `10.0.1.0/24,10.0.2.0/24`; replace with the actual subnets. Do not use all networks or a proxy hop count. |
| `SESSION_SECRET` | One stable, randomly generated **64-character hex string** representing 32 random bytes, stored as a dedicated Secrets Manager plaintext secret. Reuse the resolved value across every instance and restart. Changing it signs everyone out. |
| `DATABASE_HOST` | Existing Aurora writer endpoint, from RDS |
| `DATABASE_PORT` | `5432` |
| `DATABASE_NAME` | `srca` |
| `DATABASE_USER` | `srca_app` |
| `DATABASE_PASSWORD` | The existing application-role password, resolved from its deployment secret |
| `DATABASE_SSL` | `verify` |
| `DATABASE_SSL_CA_FILE` | Optional custom CA file path; omit to use the repository's RDS CA bundle |
| `AWS_REGION` | `us-east-2` |
| `PHOTO_BUCKET` | Existing private report-photo bucket, from S3 |
| `PHOTO_BUCKET_REGION` | `us-east-2`, or the existing bucket's actual region |
| `PHOTO_APP_ORIGIN` | The same canonical HTTPS origin as `AUTH_ORIGIN` |
| `PHOTO_CDN_HOST` | Existing CloudFront hostname, without a scheme or path |
| `PHOTO_PUBLIC_KEY_ID` | Existing CloudFront public key ID in the trusted key group |
| `PHOTO_SIGNING_KEY_SECRET_ARN` | Existing Secrets Manager ARN for the CloudFront PEM private key; this variable intentionally contains an ARN |
| `WORKSPACE_CURRENCY_CODE` | Existing agreed reporting currency; preserve the deployed value |

Keep `AUTH_PROVISIONING`, all `LOCAL_*` switches/actor IDs, and demo passwords unset in the Beanstalk runtime. Keep the independent public-inquiry configuration as it is; it does not enable staff authentication.

For `SESSION_SECRET` and `DATABASE_PASSWORD`, use Beanstalk's `aws:elasticbeanstalk:application:environmentsecrets` namespace on a supported platform, with the corresponding Secrets Manager ARN as each property's source. Beanstalk resolves it into the environment value. The instance profile needs `secretsmanager:GetSecretValue` for those specific secrets and `kms:Decrypt` if a customer-managed key requires it. Refresh the environment's instances after a secret value changes. See [AWS environment secrets](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/AWSHowTo.secrets.env-vars.html). The photo service continues to fetch its separate signing-key ARN at runtime using the existing instance profile.

## HTTPS and proxy verification

The supported path is browser HTTPS → ALB → instance nginx → Express over loopback. Express trusts loopback nginx and the configured ALB subnet CIDRs. Keep ALB X-Forwarded-For processing in **append** mode. nginx must preserve the ALB's `X-Forwarded-Proto` value and append its immediate peer to `X-Forwarded-For`; when reviewing custom proxy configuration, the corresponding directives are:

```nginx
proxy_set_header X-Forwarded-Proto $http_x_forwarded_proto;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
```

Do not overwrite the protocol with nginx's internal HTTP `$scheme`. The instance security group must accept HTTP only from the ALB security group, and Express's port must be reachable only through nginx/the instance boundary. Keep the HTTP listener redirect to HTTPS. These restrictions prevent clients from reaching a trusted proxy path directly with forged forwarding headers. [AWS documents the ALB headers](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/x-forwarded-headers.html); [Express documents proxy trust](https://expressjs.com/guide/behind-proxies/).

Over HTTPS, GET `/login` must return an enabled form, a hidden `auth_csrf` token, and `__Host-srca.sid` with `Path=/`, `Secure`, `HttpOnly`, and `SameSite=Lax`, without a Domain attribute. Authentication requests perceived as HTTP return 400. Missing config, database/session-store errors, or failed identity reads keep protected routes closed. `/health/ready` checks database connectivity only; it is not an auth-schema check.

When production configuration is invalid, startup logs `Production authentication configuration invalid:` with fixed reason codes, never setting values. `auth_initialization_failed` can also mean proxy CIDRs passed the initial format check but were rejected by Express; review the CIDR values and initialization configuration. `Production authentication unavailable:` identifies a session or identity middleware error, and `Production sign-in failed:` identifies a login-stage error; both include the error code or name. A successful readiness check does not verify access to `auth_session` or `auth_login_limit`, which need SELECT, INSERT, UPDATE, and DELETE for the runtime role.

For a temporary sign-in investigation, after the diagnostic code is deployed with approval, set `AUTH_DIAGNOSTICS=true` on the application instances. Server logs contain `Production sign-in diagnostic:` followed by a random per-request identifier and fixed stage names; group entries by that identifier. `credential_not_found` means the normalized email did not match an active, non-removed account joined to a credential in the database reached by the app. `password_verification_failed` after a found credential means the submitted password did not verify; `identity_not_found`, `credential_version_mismatch`, and `workspace_permission_missing` identify subsequent failures. The last stage before `exception` helps locate an error; the existing error log reports its code or name. These logs do not contain the submitted values, hashes, or account identifiers, but expose authentication outcomes, so restrict access and retention. Unset the flag after diagnosis. Early proxy, HTTPS, origin, and session middleware failures happen before the login handler and have their existing HTTP responses/logs.

## First accounts and project assignment

Use a controlled interactive terminal with the approved provisioning database identity, verified TLS, and the same database settings, targeting `srca`. Supply that database identity's password through approved secret injection; do not put it in a command line. The command requires database-name confirmation and accepts no account passwords or other values in arguments. Password prompts disable terminal echo.

```sh
NODE_ENV=production AUTH_PROVISIONING=true node scripts/provision-production-account.js create
```

Run it three times, first choosing `admin` (`Tech/Admin Staff`), then `worker` (`Worker`), then `reviewer` (`Report Reviewer`). Enter a distinct email and a different password-manager-generated password for each. Use 15–128 characters. The command records the first active production admin as the membership assigner; the operator's privileged database identity authorizes provisioning. Account and role creation is transactional and audited. Existing emails are never overwritten. No local credential hashes or shared demo accounts are copied or accepted.

Use the following read-only query to select the smoke-test project with an existing published form:

```sql
SELECT p.project_id, p.project_name, p.project_status,
       v.form_version_id, v.version_number
FROM public.project p
JOIN public.project_form_version v ON v.project_id = p.project_id
WHERE v.version_status = 'Published'
ORDER BY p.project_id, v.version_number DESC;
```

Choose a real test project approved for mock reporting. If none has a published form, the schema owner must prepare and publish a reviewed form using the established project/form procedure before assigning it; the provisioning command does not fabricate a form or bypass its database guards. Then run:

```sh
NODE_ENV=production AUTH_PROVISIONING=true node scripts/provision-production-account.js assign-project
```

Enter the worker email, selected project ID, and authorizing production-admin email. The command checks active accounts, `Manage assignments` on the administrator, `Submit field reports` on the worker, and the project's published form. It creates/reactivates a current assignment and records the administrator in the audit entry. The reviewer does not need a worker assignment to review submitted reports.

For a forgotten password, an authorized operator runs `reset-password` instead of `create`; it prompts for the email and a new hidden password, increments the credential version, and revokes sessions. It never activates a deactivated account or changes roles:

```sh
NODE_ENV=production AUTH_PROVISIONING=true node scripts/provision-production-account.js reset-password
```

Passwords use Node's scrypt with N=131072, r=8, p=1, a random 16-byte salt, and a 64-byte output, matching the [OWASP scrypt work factor](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). Production never verifies the legacy local-demo hash format. Password hashing uses about 128 MiB per concurrent calculation; size the instances for the login workload.

## Enabled routes and account changes

| Production surface | Authorization |
| --- | --- |
| `/login`, POST `/logout` | Session CSRF token and exact configured Origin, or matching parsed Referer only when Origin is absent |
| `/field`, assigned project details, own report reads/submissions | Active account with `Submit field reports`; current project assignment and published form rechecked on save; own edit/delete also requires `Edit own drafts` |
| `/admin`, GET project list/details | `Access admin workspace`; database data only |
| `/admin/report-reviews`, `/admin/field-reports`, latest approved project reports | `Review reports`; review mutations retain their report CSRF check, database permission checks, and prohibition on self-review; other users' drafts stay private |
| `/photos/:id/link` and report photo attachments | Active verified owner, or `Review reports` for a Submitted/Returned/Approved report; standalone draft photo POST also requires `Edit own drafts`, exact photo origin, and `X-Auth-CSRF` |
| `/profile`, `/field/profile` | Signed-in profile reads only; browser account changes remain closed |
| `/my-projects` | Read-only assigned-project access for accounts with `View assigned projects` |

The production guard explicitly closes unreviewed admin adapters: User Management, inquiry administration, CMS, statistics/finance adapters, project creation/edit/launch/delete, consent-list administration, employee/message fixtures, and every `/dev/*` route. Account/role and assignment changes use the controlled operator procedure for this release. Signup, invitation acceptance, self-service password reset, and browser profile edits are local-only/unavailable; their production entry points are closed. Do not expose these by setting `localDemo` or `LOCAL_*` flags in production.

Every authenticated request reloads the active/non-removed account, password version, roles, and permissions. Authorized account-status or role changes in Aurora take effect on the next request. Sessions persist across instances and restarts, expire after an absolute eight hours, regenerate at login, and are destroyed at logout. Login attempts share PostgreSQL counters: 10 per normalized email and 50 per trusted client IP in a 15-minute window. Throttling is not reset by a successful login or an app restart. Counters use keyed hashes rather than storing the attempted email/IP.

Production browser offline reporting is disabled: no offline scripts, configuration/sync endpoints, or shell are served. Online forms still use the durable server-side upload protocol internally. The production client retires the old demo service worker/cache and deletes its unscoped IndexedDB database on that origin; it never uploads that old data. Use a separate localhost origin for demo drafts. Account isolation must be implemented and reviewed before production offline reporting can be enabled.

Schedule these retention deletions through your existing database maintenance process, independently of the app instances:

```sql
DELETE FROM public.auth_session WHERE expires_at < CURRENT_TIMESTAMP;
DELETE FROM public.auth_login_limit WHERE window_start < CURRENT_TIMESTAMP - interval '1 day';
```

## Deployed smoke test

1. After applying the reviewed setup and enabling `AUTH_ENABLED=true`, open the canonical HTTPS `/login?returnTo=%2Ffield` in a private window. Sign in with the provisioned worker. Verify the secure cookie attributes and that only the assigned project appears. A direct `/admin/report-reviews` visit must be denied.
2. Open the assigned project → New report. Enter a visit date and a unique mock note, attach a harmless mock photo with no personal data, and submit once. Expect a submitted report whose `user_id` is the worker and a linked `photo`/`media_asset` pointer in Aurora. Reloading its detail must retain the report and photo link.
3. In a separate browser profile, sign in as the reviewer. Open Report Reviews → the project → the new report. Open its attachment and verify a short-lived signed HTTPS CloudFront link opens the mock photo; direct unsigned bucket/object access must remain denied.
4. Approve the report. Verify `review.reviewer_id` equals the reviewer and `field_report.report_status='Approved'`. For a second mock report, choose return with a note and verify the worker sees that note. Authors must be denied if they attempt to approve their own report, even if later granted review permission.
5. Log out and revisit protected URLs: sign-in must be required. Verify session continuity while requests alternate between two instances, then after an app restart. Deactivate a test account or remove a role through an authorized database change and verify the next request loses access. Existing CloudFront links remain valid for at most their five-minute signing lifetime; no new link may be issued after access is revoked.

Local validation uses `npm run test:auth:db`, which creates/drops a random loopback-only database, builds two app instances plus a fresh instance, and mocks S3, Secrets Manager, and the CloudFront signer. It must never target Aurora. The deployed ALB/nginx path, actual Aurora policies/triggers, IAM, S3 privacy, and CloudFront key configuration require the smoke test above.

## Review inventory and test results

The changes remain on main for review. The pre-existing untracked archive is untouched. No live Aurora connection, production migration, deployment, account creation, or grant was performed.

| Area | Changed files |
| --- | --- |
| Entry point and access adapters | [index.js](../index.js), [workspace-access.js](../middleware/workspace-access.js), [production-offline.js](../middleware/production-offline.js), [public.js](../routes/public.js), [workspaces.js](../routes/workspaces.js), [field-reports.js](../routes/field-reports.js), [srca-photo-routes.js](../srca-photo-routes.js) |
| Authentication and reporting services | [passwords.js](../services/passwords.js), [production-auth.js](../services/production-auth.js), [provision-accounts.js](../services/provision-accounts.js), [admin-access.js](../services/admin-access.js), [field-reports.js](../services/field-reports.js) |
| SQL and commands | [018_production_auth.sql](../migrations/018_production_auth.sql), [production-auth-grants.sql](../db/production-auth-grants.sql), [provision-production-account.js](../scripts/provision-production-account.js), [test-auth-integration.js](../scripts/test-auth-integration.js), [package.json](../package.json) |
| Login and field views | [login.ejs](../views/auth/login.ejs), [sign-in.ejs](../views/field/sign-in.ejs), [home.ejs](../views/field/home.ejs), [project-detail.ejs](../views/field/project-detail.ejs), [reporting.ejs](../views/field/reporting.ejs), [report-form.ejs](../views/field/report-form.ejs), [report-detail.ejs](../views/field/report-detail.ejs) |
| Shared views and browser cleanup | [account-preview-form.ejs](../views/partials/account-preview-form.ejs), [admin-start.ejs](../views/partials/admin-start.ejs), [field-screen-header.ejs](../views/partials/field-screen-header.ejs), [field-screen-start.ejs](../views/partials/field-screen-start.ejs), [field-offline-scripts.ejs](../views/partials/field-offline-scripts.ejs), [head.ejs](../views/partials/head.ejs), [workspace-session.ejs](../views/partials/workspace-session.ejs), [production-online.js](../public/js/production-online.js) |
| Tests and documentation | [passwords.test.js](../tests/passwords.test.js), [production-auth-integration.test.js](../tests/production-auth-integration.test.js), [local-login-autofill.test.js](../tests/local-login-autofill.test.js), [routes.test.js](../tests/routes.test.js), [README.md](../README.md), this deployment guide |

Validation on disposable local PostgreSQL 18 and Node 24:

- Production auth integration: **8 passed**. Coverage includes config/HTTPS failure, login/logout CSRF and origins, generic failures, inactive/removed accounts, normalized email, protected URLs, shared sessions/restarts, expiration/revocation, shared throttling and trusted IP handling, runtime credential write denial, provisioning/assignment, mocked photo upload/signing, draft privacy, report ownership, self-review denial, return, and approval.
- `node --test tests/*.test.js`: **34 passed, 3 failed, 10 skipped**. The three failures are existing route assertions for workspace navigation, the previous review-history design, and the previous navigation list. All three were reproduced against an unchanged main snapshot. Production DB tests skip in this command and were run separately above.
- Existing role integration: **1 failed**, at its outdated public login-navigation assertion, also reproduced on unchanged main.
- Existing field integration: **4 passed, 2 failed**. Assigned projects, durable sync, sync HTTP protection, and financial reports passed. The old local credential fixture fails before obtaining a cookie, and the old review-history test expects returned reports in a submitted-only query; both failures were reproduced on unchanged main.
- Editor diagnostics and Git whitespace checks passed. The interactive terminal password prompt itself and the deployed HTTPS/Aurora/AWS smoke test have not been exercised against production.
