# Production public, admin, and field connections

This follows [production sign-in](production-sign-in.md). All changes are local to the main working tree for review. No deployment, Aurora connection, live SQL, AWS change, account creation, or credential commit was performed. The pre-existing deployment ZIPs are untouched. Authentication remains application-managed; there is no Cognito integration. Every production actor comes from `req.user.user_id` and every persistent query uses `app.locals.db`.

## Behavior and authorization

- Tech/Admin Staff and Leadership / Administrator can manage projects, access and assignments, inquiries, content, and reports. New permissions `Manage projects` and `Publish website content` are granted only to these two roles. The existing Board policy is preserved; this release does not add those two permissions to Board. Project mutations require both `Manage projects` and `Manage assignments`. All direct action URLs have server checks, exact canonical-origin checks, and CSRF protection.
- Projects save as Planning (`Planned` in PostgreSQL), can be completed and launched, and retain assignment history when the team changes. Eligible members are active, nonremoved Workers. User Management can change assignments on other projects under its existing role policy. Status changes are transactional and audited. Reports or financial records prevent returning an active project to editable Planning. Only eligible Planning projects can be deleted. The first worker report creates the existing default published form if none exists; no demo forms are copied into production.
- CMS reads/publishes content and metadata in Aurora. Image uploads are decoded, stripped of metadata, resized, and encoded as JPEGs in S3 under immutable `cms-public/<sha256>.jpg` keys. Uploaded URLs must be registered CMS assets or bundled editor images; arbitrary URLs and local demo uploads cannot be published in production. A failed upload or database transaction returns an error, not success. Text publication works without image-upload configuration. Uploaded-but-unpublished objects can remain as unused assets; there is no automatic CMS-object deletion in this release.
- Profile changes require the current production password and the existing 15–128 character scrypt password policy. Normalized email uniqueness remains enforced. Email or password changes increment the credential version and revoke every session, including the current browser; sign in again. Profile verification uses the shared PostgreSQL throttle. Production never writes to `local_admin_credential`.
- Add User creates an Invited account with selected roles. Open its details in Inactive and create a setup link; the modal also offers this step. No email is sent. Share the copyable HTTPS link privately. Its secret is in the URL fragment, which browsers do not send to ALB/nginx logs; JavaScript clears the fragment and exchanges it through a CSRF-protected POST body. Only its SHA-256 digest is stored; it expires after 24 hours and works once. Issuing another link revokes the previous one. Completion creates `account_password` and activates the account atomically, then redirects to sign-in. Links are unavailable for accounts already holding a production credential; forgotten-password resets remain the controlled operator command in the sign-in guide. Do not enable request-body/session logging at proxies or application monitoring.
- The production login page links to /signup. A visitor can submit a name, email, and requested role for review. The request does not set a password or assign a role. Administrators approve or reject access requests in User Management. Approval assigns an approved role but does not import a local password or bypass production setup. An approved request without a production password remains Invited; issue its setup link from account details. Rejection deactivates the account. Activation without a credential is denied. Deactivation, removal, and identity/status changes revoke sessions; current roles/status are still reloaded every request. Self-removal and last-access-manager protections remain.
- Workers retain assigned-project, owner, and draft-edit restrictions; Report Reviewer, Partner, and Donor permissions are not broadened. Consent documents remain in `field_report_attachment.content`, accessible to their owner and the existing Tech/Admin Staff, Leadership / Administrator, and Board policy; Report Reviewer alone cannot open consent documents. Private photos retain S3 keys, existing CloudFront signing settings, and five-minute signed links.
- A returned report is revised into a new Submitted row linked by `previous_report_id`; the original remains immutable. Retained consent documents are copied and retained photos reference the same immutable media asset. Photo authorization checks the requested report before signing its referenced asset, including an asset retained from an earlier revision. Cleanup checks every live reference before deleting an object. Parent revisions advance transactionally for detail, attachment, photo-pointer, and expense writes. Pending-review queues exclude reviewed history; authorized historical details remain available through `/admin/field-reports/:id`, and workers can read their own history.
- Public inquiries still save independently of authentication and screening. Manual staff management works without provider credentials. Preview/demo routes, fixture-only employee/message pages and unfinished browser password-reset flows remain closed in production. There is no automatic email delivery. Public navigation remains the team's existing three-link design; staff open `/login` directly.

## Manual database order

Use the **schema/object owner**, not `srca_app`, connected deliberately to database `srca` on the Aurora writer with verified TLS. The application does not execute migrations on startup. Never run the demo reset or combined historical update scripts.

1. Run the read-only [preflight](../db/production-connections-preflight.sql). A missing-object error is also a failed preflight. Review schema, normalized-email duplicates, role policy, identity columns, triggers, ownership, and existing privileges. Keep an approved schema backup/change record through your existing process.
2. Verify original schema and individually applied reporting 007–012, Planning-draft [013_allow_planning_project_drafts.sql](../migrations/013_allow_planning_project_drafts.sql), screening [013_inquiry_screening.sql](../migrations/013_inquiry_screening.sql), photo [014_field_photo_storage.sql](../migrations/014_field_photo_storage.sql), [015_allow_pending_report_photos.sql](../migrations/015_allow_pending_report_photos.sql), and financial [015_financial_field_reports.sql](../migrations/015_financial_field_reports.sql). Photo and financial migrations are already installed on Aurora; do not rerun them. Verify [016_role_permissions.sql](../migrations/016_role_permissions.sql) without unnecessarily rerunning its grant-replacement statements. Verify inquiry 003–006 according to the existing schema. The two 013 and two 015 filenames are distinct migrations, not interchangeable numbers.
3. Verify [018_production_auth.sql](../migrations/018_production_auth.sql) is installed. Apply [019_admin_inquiry_permission.sql](../migrations/019_admin_inquiry_permission.sql) only if missing. That existing file defines the team's inquiry permission, including its existing Board policy.
4. Apply **[020_production_connections.sql](../migrations/020_production_connections.sql)** once. It creates `account_setup_token`, ensures the empty access-request table exists, and adds the two narrowly scoped permissions. It does not run migration 017's local-password backfill and does not copy local credentials.
5. Apply **[021_report_child_revisions.sql](../migrations/021_report_child_revisions.sql)** once. It adds child-write triggers while preserving `srca_guard_report` and the existing monotonic revision trigger. This does not rewrite already-applied history migrations.
6. Review the existing [production-auth-grants.sql](../db/production-auth-grants.sql) and [production-workspace-grants.sql](../db/production-workspace-grants.sql). Apply any missing baseline grants, then apply **[production-connections-grants.sql](../db/production-connections-grants.sql) last**. The original auth grants revoke credential writes, so rerunning them later requires reapplying the follow-up grants. Runtime credential writes are limited to INSERT of `(user_id,password_hash)` and UPDATE of `(password_hash,credential_version,updated_at)`; no credential DELETE or ownership is granted. These privileges authorize the application operations, not direct user SQL access. New auth/setup tables use no new sequences. Sequence USAGE is resolved only for approved tables' actual identity/serial columns, including CMS, projects/budgets, memberships, and inquiry links. Cleanup additionally needs the included media DELETE privilege.
7. Rerun preflight and compare privileges with the three grant scripts. Inspect inherited/PUBLIC grants too: grants are additive, and these scripts do not silently revoke unrelated team privileges. `srca_app` must not own or inherit ownership of the authentication tables. Use the provisioning command from the sign-in guide only if a first admin is still needed; nothing provisions accounts automatically.

Example manual execution pattern (connection variables belong to the operator's secure terminal; do not embed a password in argv):

```sh
psql -X -W -v ON_ERROR_STOP=1 -d srca -f db/production-connections-preflight.sql
psql -X -W -v ON_ERROR_STOP=1 -d srca -f migrations/020_production_connections.sql
psql -X -W -v ON_ERROR_STOP=1 -d srca -f migrations/021_report_child_revisions.sql
# Apply reviewed missing baseline grants first, then:
psql -X -W -v ON_ERROR_STOP=1 -d srca -f db/production-connections-grants.sql
```

Set the approved writer endpoint, schema-owner username, `PGSSLMODE=verify-full`, and RDS CA path in that terminal. No command above has been executed against Aurora by this task.

## Beanstalk environment and AWS configuration

Preserve every existing authentication, database, and photo value from the [sign-in guide](production-sign-in.md). The following table is the production checklist; secrets must resolve to secret contents except the photo signing-key ARN.

| Variable | Required value/source |
| --- | --- |
| `NODE_ENV` | `production` |
| `AUTH_ENABLED` | `true` after SQL/grants/HTTPS verification |
| `AUTH_ORIGIN` | `https://solomonrca.4-11.is404.net` |
| `AUTH_TRUSTED_PROXY_CIDRS` | Actual comma-separated ALB subnet IPv4 CIDRs from the VPC configuration |
| `SESSION_SECRET` | Existing stable 64-hex secret, resolved by Beanstalk environment secrets, identical on all instances |
| `DATABASE_HOST`, `DATABASE_PORT` | Existing Aurora writer endpoint; `5432` |
| `DATABASE_NAME`, `DATABASE_USER` | `srca`, `srca_app` |
| `DATABASE_PASSWORD` | Existing app-role secret, resolved by Beanstalk |
| `DATABASE_SSL`, `DATABASE_SSL_CA_FILE` | `verify`; optional custom CA path, otherwise bundled public RDS CA |
| `AWS_REGION` | `us-east-2` |
| `PORT` | `8080`, matching the checked-in nginx upstream |
| `WORKSPACE_CURRENCY_CODE` | `SBD`, matching current field expense validation and workspace totals |
| `PHOTO_BUCKET`, `PHOTO_BUCKET_REGION` | Existing private photo bucket and its region |
| `PHOTO_APP_ORIGIN` | Same canonical HTTPS origin as `AUTH_ORIGIN` |
| `PHOTO_CDN_HOST`, `PHOTO_PUBLIC_KEY_ID`, `PHOTO_SIGNING_KEY_SECRET_ARN` | Preserve existing hostname, trusted public key ID, and PEM-secret ARN |
| `CMS_MEDIA_BUCKET` | Approved S3 bucket for public website assets; use a separate bucket if available, or the existing bucket with strictly separated prefix policies |
| `CMS_MEDIA_BUCKET_REGION` | Actual CMS bucket region, normally `us-east-2` |
| `CMS_MEDIA_CDN_ORIGIN` | Canonical HTTPS origin of the approved existing CloudFront distribution, no path/trailing slash; its `cms-public/*` behavior must reach the CMS bucket |
| `FIELD_OFFLINE_ENABLED` | `true` enables the account-scoped client and sync HTTP routes; absent/false keeps the retiring-worker/online-only behavior |
| `PUBLIC_INQUIRIES_ENABLED` | Existing independent `true` flag after its load-balancer rate limit is configured |
| `PUBLIC_INQUIRY_ORIGIN` | `https://solomonrca.4-11.is404.net` |

Keep `AUTH_PROVISIONING` and all `LOCAL_*` settings unset in the running Beanstalk environment. Disable temporary `AUTH_DIAGNOSTICS` after any deliberate investigation. Preserve the current ALB/nginx forwarding and security-group restrictions. The checked-in nginx location now allows 105 MiB multipart bodies for the existing ten-file/10-MiB report limit; Express retains 5-MiB CMS image, 512-KiB sync-chunk, and smaller form/JSON limits. Include both hidden configuration directories when packaging.

CMS uses no new AWS service or automatically created resource. The instance profile needs `s3:PutObject` on **`arn:aws:s3:::<CMS_MEDIA_BUCKET>/cms-public/*`** only for this addition. Do not grant CMS access to `field-photos/*`. Retain existing photo `s3:PutObject`, `s3:GetObject`, and `s3:DeleteObject` on **`arn:aws:s3:::<PHOTO_BUCKET>/field-photos/*`**, the existing photo signing secret's `secretsmanager:GetSecretValue`, and the environment-secret permissions. If customer-managed KMS encryption is used, grant only the relevant key's required `kms:GenerateDataKey`/`kms:Decrypt` operations to the writer/reader identities and CloudFront as appropriate.

Keep S3 Block Public Access on and do not add public bucket ACLs. An authorized AWS operator must configure/reuse OAC and a bucket-policy statement allowing `cloudfront.amazonaws.com` `s3:GetObject` on the **CMS `cms-public/*` prefix**, conditioned on the existing distribution's exact `AWS:SourceArn`. Configure an explicit `cms-public/*` cache behavior pointing to that origin with GET/HEAD, HTTPS, and viewer-signature restriction **off for this prefix only**. Preserve the existing `field-photos/*` behavior, trusted key group, origin policy, and signature requirement. Behavior order matters; no unsigned public behavior may match `field-photos/*`. Immutable CMS URLs need no invalidation when an image changes. See AWS [OAC/bucket policy](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html) and [cache behavior restrictions](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistValuesCacheBehavior.html). No live IAM, bucket policy, or distribution setting was changed here.

Screening remains optional. Existing variables are `INQUIRY_SCREENING_PROVIDER` (`openai` or `gemini`), `INQUIRY_SCREENING_MODEL` (an actually available provider model), and the matching secret `OPENAI_API_KEY` or `GEMINI_API_KEY`. Optional mailbox verification uses `ZEROBOUNCE_API_KEY`. Leave them unset until the approved provider/account/data-sharing configuration is ready. No keys or model access were invented or verified. Unavailable screening shows Unscreened; manual inquiries remain usable. Before enabling anonymous inquiries publicly, configure a shared load-balancer/WAF rate limit covering both POST aliases, case/trailing-slash equivalents, and the paths accepted by Express, as required by the existing public-inquiry release.

## Offline operations and maintenance

With `FIELD_OFFLINE_ENABLED=true`, the existing client uses `srca-field-local-v2-user-<id>` IndexedDB stores for reports, snapshots, blobs, and immutable sync jobs. Server pages derive the scope after production identity verification. Every sync request carries `X-Offline-Scope`, checked against that identity, and writes require the current session's report CSRF token and canonical Origin. Another user's cookie cannot submit a saved job. Logout clears the active scope; account switching invalidates other field tabs and access checks run again when opening/finishing IndexedDB operations. Old unscoped v1 data is deleted and never uploaded. Offline data is not encrypted and should only be used on an approved account/device/browser profile; a signed-in account can resume its own drafts after reauthentication.

The service worker caches an explicit static shell/script/style allowlist only. It never caches authenticated admin/report HTML, private attachments, or signed photo responses. Expired sessions require reauthentication before sync. Existing operation receipts, reserved IDs, stable S3 keys, chunk hashes, revision checks, conflict prompts, and cancellation cleanup remain. A returned revision keeps the historical original; retries of the same completed operation return its existing receipt. Browser airplane-mode behavior still needs the deployed browser check below; automated tests cover scope switching and the real HTTP/server protocol.

Schedule `NODE_ENV=production npm run cleanup:field-photos` using your **existing** approved scheduler/maintenance host, for example every 15 minutes. Use the same verified database and private-photo environment settings and instance-role permissions, with no demo flags. It processes the durable `field_photo_cleanup` queue and refuses to delete referenced media; failures leave entries retryable. This task does not create a paid scheduler or invoke cleanup against production. Keep the existing auth-session/throttle retention job; add:

```sql
DELETE FROM public.account_setup_token
WHERE expires_at < CURRENT_TIMESTAMP - interval '7 days';
```

## Verification and browser release check

Automated tests use Node 24 and PostgreSQL 18 in disposable loopback databases. AWS storage/signing is mocked; this proves application requests and persistence, not live IAM or CloudFront connectivity. Detailed commands/results are recorded below after final verification.

1. Public: submit a harmless Get Involved inquiry with a unique note. Confirm success, then find the same inquiry in the authorized staff directory after reload/on a second instance. Verify related pillars/support rows in Aurora with a read-only query. With screening keys absent, save staff notes and move its status anyway.
2. Admin: sign in over canonical HTTPS. Create a Planning project with a unique name; reload its details in another browser/instance. Edit all fields and team, launch, change status, and verify persistence. Create/delete a separate eligible Planning draft; deletion of a launched/historical project must fail. Publish a short text change and harmless image, reload the public page after an app restart, then restore the original content deliberately.
3. Accounts: Add User with a unique worker email, copy its setup link privately, complete setup in a private window, then verify replay fails. Assign the worker to the test project. Submit a test request from /signup, approve it in User Management, and use the setup link to activate it. Verify an unapproved request cannot sign in. Verify deactivation/removal revokes existing sessions and Partner/Donor/Worker direct admin mutations are denied. Change a test profile's email/password with its current password; old sessions/password must fail and the new credentials must work. No automatic email delivery is expected.
4. Worker/reviewer: worker signs in over HTTPS, opens the assigned project, submits a harmless mock-photo report and a financial report with itemized SBD expenses, and reloads both. Reviewer opens the photo through its signed CloudFront link, approves one report, and returns another with a note. Worker revises the returned report; Aurora must contain a **new** row with `previous_report_id` pointing to the unchanged original. Self-review and another worker's photo access must fail. Confirm unsigned private-photo access is denied and signed links expire after five minutes.
5. Offline: on an approved worker browser, load the project while online, enable airplane mode, create/edit a report with a mock photo, and reopen the static offline shell. Restore connectivity, interrupt sync during upload, then retry twice. Check one final report/photo set and one receipt. In another tab/session, change to a different account and verify the first account's drafts are unavailable and cannot sync. Log out, expire a session, and deactivate the worker in separate runs; sync must require proper sign-in and must retain unsent work. Exercise a conflicting edit in a second tab; require an explicit conflict choice.

Do not release until the manual schema/grants, CMS origin/IAM policy, cleanup schedule, and live HTTPS smoke checks are complete. Those are deployment prerequisites, not actions performed by uploading an archive.

## Clean deployment ZIP

Build from the reviewed checkout, including uncommitted deliverable files if intentionally deploying them. Do not use a historical ZIP or a source archive that omits new files. Preserve the public RDS **CA** certificate and hidden Beanstalk/nginx directories; never include private signing keys or local secrets. From the repository root:

```sh
set -e
task_stage=$(mktemp -d)
task_zip="$PWD/../srca-production-connections-$(date -u +%Y%m%dT%H%M%SZ).zip"
test ! -e "$task_zip"
rsync -a --exclude='.DS_Store' --exclude='__MACOSX' --exclude='node_modules' \
  --exclude='.env' --exclude='.env.*' --exclude='*.local.json*' \
  --exclude='*.key' --exclude='*private*.pem' \
  index.js package.json package-lock.json srca-photo-routes.js srca-rds-ca.pem \
  config middleware routes services views public data scripts db migrations docs \
  .platform .ebextensions README.md "$task_stage/"
(cd "$task_stage" && zip -qr "$task_zip" .)
unzip -Z1 "$task_zip"
```

Inspect the listing for root-level application/package files, `.platform/nginx/...`, `.ebextensions/...`, the public CA, and the new SQL/services. Confirm it contains no `node_modules`, local secrets, private PEM keys, deployment archives, `__MACOSX`, or `.DS_Store`. The archive must have **no enclosing parent directory** ([AWS source bundle requirements](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/applications-sourcebundle.html)). Beanstalk installs locked dependencies. Upload only after reviewing the diff and applying the approved manual prerequisites; the commands above do not deploy.

## Final test results

Database commands used `SRCA_TEST_PG_PORT=55439` on a disposable loopback PostgreSQL 18 cluster. Substitute your disposable local test port. Each runner creates and drops its own random database; none targets Aurora. Node 24 was used.

| Command | Last completed result |
| --- | --- |
| `node --test tests/*.test.js` | 47 passed, 0 failed, 11 database tests skipped here and exercised separately below |
| `npm run test:connections:db` | 8 passed, 0 failed |
| `npm run test:auth:db` | 8 passed, 0 failed |
| `npm run test:field:db` | 6 passed, 0 failed |
| `npm run test:users:db` | 1 passed, 0 failed |
| `npm run test:roles:db` | 1 passed, 0 failed |
| `npm run test:inquiries:db` | 2 passed, 0 failed |

Stale tests were aligned with the existing three-link public navigation, pending-only review queue, current report form, explicit local login permissions, and SBD expenses. Authorization assertions were retained, and production denied-write tests use each account's own valid CSRF token. Expected failure-injection logs include unavailable CMS storage/database privileges and auth schema, plus the existing pg concurrent-query deprecation warning. All completed runs above passed.

**Final review changes have not been rerun:** the sync manifest now preserves the online form's `preserve_child_consent` field, and production sync start/finish explicitly recheck `Edit own drafts` for updates/deletes. Regression assertions for retained consent and permission revocation were added to the production-connections suite. The requested disposable-database restart/rerun was declined, so the table records the last completed run before those final changes. Run `npm run test:connections:db`, `npm run test:field:db`, and `node --test tests/*.test.js` on a disposable local database before release. The disposable cluster was already stopped; the declined restart did not run.

Editor diagnostics passed, and an earlier whitespace check passed. The final elevated inventory/expanded syntax-check command was declined and was not run. The test runs above completed and their logs were read afterward. Not exercised: live Aurora schema/permissions, ALB/nginx HTTPS/body limits, actual S3/IAM/OAC/CloudFront, real screening providers, the interactive operator password prompt, or a full browser airplane-mode/multi-tab smoke test. Browser VM tests cover fragment exchange, scope switching/logout, and static cache interception; database integration covers the HTTP sync protocol, retry receipts, and revision conflicts. Mocked AWS is not proof of live connectivity. No deployment ZIP was built or uploaded.

## Changed-file inventory

Pre-existing deployment ZIPs are excluded and remain untouched. No dependencies were added.

- Configuration/docs: [.env.example](../.env.example), [nginx application location](../.platform/nginx/conf.d/elasticbeanstalk/00_application.conf), [README.md](../README.md), [production-sign-in.md](production-sign-in.md), this guide, [package.json](../package.json).
- App and access: [index.js](../index.js), [workspace-access.js](../middleware/workspace-access.js), [production-offline.js](../middleware/production-offline.js).
- Routes: [field-reports.js](../routes/field-reports.js), [inquiries.js](../routes/inquiries.js), [public.js](../routes/public.js), [users.js](../routes/users.js), [workspaces.js](../routes/workspaces.js), [srca-photo-routes.js](../srca-photo-routes.js).
- Services: new [production-accounts.js](../services/production-accounts.js) and [cms-media.js](../services/cms-media.js); updated [production-auth.js](../services/production-auth.js), [admin-access.js](../services/admin-access.js), [user-management.js](../services/user-management.js), [cms-content.js](../services/cms-content.js), [page-content.js](../services/page-content.js), [field-reports.js](../services/field-reports.js), [field-sync.js](../services/field-sync.js).
- New SQL: [020_production_connections.sql](../migrations/020_production_connections.sql), [021_report_child_revisions.sql](../migrations/021_report_child_revisions.sql), [production-connections-grants.sql](../db/production-connections-grants.sql), [production-connections-preflight.sql](../db/production-connections-preflight.sql).
- Browser scripts: new [account-setup.js](../public/js/account-setup.js); updated [field-service-worker.js](../public/field-service-worker.js), [field-offline.js](../public/js/field-offline.js), [field-sync.js](../public/js/field-sync.js), [production-online.js](../public/js/production-online.js), [page-editor.js](../public/js/page-editor.js), [inquiry-email-editor.js](../public/js/inquiry-email-editor.js), [report-detail.js](../public/js/report-detail.js).
- Admin/auth views: [project-create.ejs](../views/admin/project-create.ejs), [project-detail.ejs](../views/admin/project-detail.ejs), [user-detail.ejs](../views/admin/user-detail.ejs), [profile.ejs](../views/auth/profile.ejs), [profile-simple.ejs](../views/auth/profile-simple.ejs), [worker-setup.ejs](../views/auth/worker-setup.ejs).
- Field/shared views: [project-detail.ejs](../views/field/project-detail.ejs), [report-detail.ejs](../views/field/report-detail.ejs), [reporting.ejs](../views/field/reporting.ejs), [admin-start.ejs](../views/partials/admin-start.ejs), [field-offline-scripts.ejs](../views/partials/field-offline-scripts.ejs), [head.ejs](../views/partials/head.ejs).
- Tests/runner: new [production-connections-integration.test.js](../tests/production-connections-integration.test.js), [production-browser-safety.test.js](../tests/production-browser-safety.test.js), [production-workspace-schema.sql](../tests/fixtures/production-workspace-schema.sql); updated [test-auth-integration.js](../scripts/test-auth-integration.js), [production-auth-integration.test.js](../tests/production-auth-integration.test.js), [production-workspace-access.test.js](../tests/production-workspace-access.test.js), [field-project-workspace.test.js](../tests/field-project-workspace.test.js), [field-report-integration.test.js](../tests/field-report-integration.test.js), [financial-field-reports-integration.test.js](../tests/financial-field-reports-integration.test.js), [role-access-integration.test.js](../tests/role-access-integration.test.js), [routes.test.js](../tests/routes.test.js).
