# User Management integration dependencies

The V10 page shell and Add User form preview are available in the local demo workspace. The values shown in the summary cards are unavailable, not zero; the directory and submission controls are disabled. The demo session is not a real account and cannot authorize access to user records or mutations. User detail and create/update/delete endpoints return 503.

## What was found

The repository, its checked-in branches and the supplied deployment archive contain no normalized user schema, migrations, real authentication or persistent session store. The only login is a loopback-only demo account. The application has a Knex/PostgreSQL connection for its health check, but no user repository, no configured database credentials in this environment, and no PostgreSQL schema available to inspect. The signup and profile screens are previews. There is no verified relationship to project assignments, field reports or the financial ledger.

## Connect when the team supplies the schema and auth

1. Map the existing account entity and role model to the UI; do not create a second independent account table. Decide how case-insensitive uniqueness, invitation/setup tokens, soft deletion, audit records and historic foreign keys fit that schema. Ensure one role per account, unique normalized username/email, and a transactional last-Tech safeguard.
2. Replace demo login with verified password authentication, a persistent session store, session regeneration, secure cookies, CSRF protection, rate limiting and staff MFA. Reload the active actor and role from the database for requests. Invalidate/revoke sessions on role change and account removal.
3. Implement parameterized PostgreSQL queries against the agreed schema for global counts, filtered/searchable ordered directory with `LIMIT`/`OFFSET`, details and transactional create/update/archive. Run role/target checks on the server for every request, including checking the existing role, requested role, self-account protections and last-Tech protection. Lock or otherwise serialize concurrent last-Tech changes.
4. Create one-time, expiring, single-use setup tokens stored only as hashes and a secure delivery/redeem flow; no shared password. Account changes must record an audit event, remove active assignments according to the team's actual rules, and preserve historical report/financial references.
5. Integrate existing signup and profile routes against that same account model. Server-side signup always assigns Registered User; own-profile updates cannot change role. Enforce authenticated Field Staff-or-higher access to other people's profiles.
6. Re-enable the filters, directory, add/edit/view dialogs and POST routes only once all server checks and CSRF are active. Map uniqueness violations to field errors, preserve entered values on validation errors, and implement a named delete-confirmation dialog. Test all access levels and parallel uniqueness/last-Tech changes against a disposable PostgreSQL database, never a shared RDS instance.

`services/user-policy.js` contains standalone role and validation rules as a starting point, but they are not an authentication system or wired to database mutations. The UI's available roles in the preview do not grant permissions. MFA, login, signup, PostgreSQL CRUD, email delivery, account invitations and audit logging are not implemented by this phase.
