# User Management and access

The role-based account flows run in the loopback-only development workspace with a local PostgreSQL database. They are not production sign-in: browser User Management remains closed in production. Use fictional records for local demos. See the [production sign-in guide](production-sign-in.md) for supported production routes and [security and data](security.md) for remaining controls.

## Local setup

Configure the database and set `LOCAL_USER_DIRECTORY=true` and `LOCAL_USER_ACTOR_ID` in `.env.local`. Apply `db/local-admin-credentials.sql`, `migrations/016_role_permissions.sql`, and `migrations/017_access_requests.sql` after the existing schema and earlier migrations. The role migration replaces the grants for the named permissions on the supported roles; review its SQL before applying it to another database. It does not create real staff accounts. The local bootstrap account is a development shortcut, not a verified staff identity.

## Roles

The database role and permission tables are the source of role grants. Accounts may have multiple roles, and their permissions combine. Active roles and permissions are reloaded on each request. The supported roles are:

| Role in the database | Workspace access |
| --- | --- |
| Tech/Admin Staff; existing Leadership / Administrator | Admin workspace and field app; manage accounts and assignments; submit reports for all published project forms; review other people's reports. |
| Board Member | Admin workspace and user management; assign projects; submit reports for assigned projects and review other people's reports. |
| Worker | Field app and reports for assigned projects. |
| Partner; Donor | Read-only website view of actively assigned projects and their latest approved general report update. |

Partner and Donor have the same grants. User Management assigns projects using the existing `worker_project_assignment` table. Removed or expired assignments no longer appear in the Partner/Donor view. Report ownership and project assignment checks are made on the server. Staff cannot review their own reports. The Tech test access includes all projects with published reporting forms.

## Account creation

* **Request access:** A visitor submits their name, email, requested role, and password. The pending account has no assigned role and cannot sign in. A manager reviews the request, chooses the actual role, and approves or rejects it. Rejection deletes the pending request and its unused account and credential, so the person can submit another request. Requests created before the requested-role field show “Not specified.”
* **Manager-created account:** The manager enters a name, email, and at least one role. The new account is Invited. Open its details and select **Create setup link**, then share that link privately. The recipient sets their own password and the account activates. Links expire after 24 hours, work once, and issuing a replacement revokes the previous link. The local application generates localhost links; they work only on the machine running the server. Email delivery is not implemented.

Sign-in uses the same email and password for both workspaces. The default destination follows the account's permissions. A manager must let requesters know when their account is approved; the app does not send notifications. A manager can issue a one-time password reset link for an active account from its details; a signed-in user can also change their password in My Profile. Existing sessions are not revoked on a password change in this local demo.

`services/access-approval-email.js` prepares the future approval message using a configured HTTPS dashboard link or, for Field Staff, an app download link. It is not connected to SES and does not send or queue mail. SES delivery, verified sender and actual dashboard and app download URLs must be configured and connected before notifications can be sent.

Deactivation blocks sign-in and preserves historical records. Deletion removes access, roles, pending invitations, active project assignments, organization memberships and the login identifier, while retaining the name on historical records. Verified account mutations record the actor in the audit log. The local demo bootstrap identity is not verified.

Run `npm run test:roles:db` and `npm run test:users:db` with a local PostgreSQL test user that can create databases. Each test creates and drops a separate disposable database.
