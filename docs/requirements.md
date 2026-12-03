# Requirements and decisions

## Navigation contract

Public: Home, About, Get Involved. Privacy and account access are utility pages. Admin: Overview, Projects, User Management, Partner Inquiries, Finances, Edit Page, Communications. Field: Home, Projects, Reporting, with project details as a child. Admin and field routes use a local demo sign-in in development; outside development they remain closed until secure access is implemented.

## Decisions against the original client wishlist

| Decision | Problem addressed | Status |
| --- | --- | --- |
| Keep programs and accountability within About rather than adding public tabs | A small, consistent navigation helps visitors find SRCA's work | Page structure in place; verified details pending |
| Review Get Involved submissions in Partner Inquiries | Keep inquiry review separate from account and ledger records | Local preview and local database workflow; production access pending |
| Use the team's Tech / Board Member / Field Staff hierarchy rather than the original admin / editor / viewer labels | Aligns permissions with the team's field and board workflows | Planned; development access is open without role checks |
| Keep account management distinct from inquiries rather than using the user directory as a CRM | A public inquiry should not create an account or grant permissions | Planned; both services unavailable |
| No payments, university applications, or standalone map pages | Focus the first delivery on communication and reliable field reporting | Deferred by V13 |
| No public photos until consent is confirmed | Protect people pictured, especially children | Illustration placeholder in use |

## Status and evidence

| Requirement | Status / evidence |
| --- | --- |
| Express, EJS, public routes and responsive shared layout | Initial implementation; see automated route checks |
| Admin and field route/template hierarchy | Skeleton pages are open in development; routes fail closed outside development |
| PostgreSQL, normalized schema, ERD and IS 402 workbook | Not supplied; team design and implementation pending |
| Secure login, signup, role checks, sessions, MFA, CSRF, audit | Real authentication and authorization remain unimplemented; local demo user and inquiry mutations use CSRF tokens and demo audit records |
| Partner inquiry review | Active and past inquiry tables, 15 per page; optional local database completion with audit; production access pending |
| Project CRUD, financial ledger and public inquiry submission | Not implemented |
| Offline field reporting, photos/consent, sync and review | Not implemented; airplane-mode acceptance test pending |
| Approved data-derived public results | Not implemented; no invented statistics displayed |
| External API required by IS 403 | Not implemented; service choice and real call pending |
| WCAG 2.2 AA and slow-3G / under-1-MB verification | Responsive semantic foundation; full testing and evidence pending |
| AWS, custom DNS, TLS, database, backups, cost estimate and handoff evidence | Not provisioned or tested |
| Final logo exports and consented client media | Not supplied; provisional mark and illustration only |
| AI features, email and optional client wishlist features | Not implemented |

The original class rubric remains authoritative. V13 must/should/could/won't priorities and detailed acceptance tests are in the supplied specification. No completion or client approval is implied by a page skeleton.

## AI assistance disclosure

Codex inspected the supplied V13 specification, prototype and assignment, and generated this initial application structure, placeholder visual assets, documentation and automated checks. The checks recorded in this repository and the reported local browser check were run during this work. The team still needs to review the code, copy, accessibility, design decisions and client-facing claims before release.

## Partner Inquiries

Unresolved and Contacted records appear as active; Closed and Converted records appear as past. A status selector moves inquiries between tabs and records a specific outcome separately from the submitted inquiry type. Older converted records retain an unspecified outcome until reviewed. The demo uses fictional examples unless explicitly connected to a local database. When the local database is enabled, the Get Involved form submits inquiries. Production access remains disabled until the public and staff integrations are secured.

## Temporary development access

At the team's request, the common workspace guard permits a loopback-only demo login in the Express development environment. The existing guard remains the integration point for real authentication and authorization, and workspace routes return 503 outside development. Development shortcuts make the workspaces easy to reach. This does not meet the class requirement for a secure login; it must be replaced before real staff or database data are exposed.
