# Requirements and decisions

## Navigation contract

Public: Home, About, Get Involved. Privacy and account access are utility pages. Admin: Overview, Projects, User Management, Donor Page, Finances, Edit Page, Communications. Field: Home, Projects, Reporting, with project details as a child. Admin and field routes are temporarily accessible without sign-in in development; outside development they remain closed until secure access is implemented.

## Decisions against the original client wishlist

| Decision | Problem addressed | Status |
| --- | --- | --- |
| Keep programs and accountability within About rather than adding public tabs | A small, consistent navigation helps visitors find SRCA's work | Page structure in place; verified details pending |
| Keep donor information in Get Involved and the admin Donor Page | Separates public partnership pathways from private account and ledger data | Donor design preview with fictional data; secure integration pending |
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
| Secure login, signup, role checks, sessions, MFA, CSRF, audit | Not implemented; development workspaces are openly navigable and no state-changing forms are enabled |
| Donor directory and per-donor giving | Read-only fictional organizational spotlight preview with search, profiles and linked giving; database, curation, access control and real ledger links pending |
| Project CRUD, financial ledger, content publishing, inquiry processing | Not implemented |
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

## Donor page decision and data integration

The current team request narrows this page to users with the Donor role and adds a per-donor giving history. This supersedes the V13 donor-page direction to include Funders and avoid individual attribution unless a relationship was adopted. The preview only attributes a donation where a ledger transaction carries an explicit donor user ID. It excludes grants, unlinked donations and other roles; a zero linked total does not establish that the person never gave. No name or email matching is used.

[The fixture](../data/donor-preview.js) separates user and ledger records and stores fictional amounts as integer SBD cents. [The page service](../services/donors.js) is an in-memory preview adapter, not an ERD or production repository. Once the team agrees on the normalized schema, represent the donor association explicitly with suitable referential rules and use PostgreSQL numeric amounts, parameterized queries, database-side filtering and pagination. Keep the ledger as the single source of truth. Reconcile how unlinked donations are reviewed, how adjustments/refunds are represented, and how funders and organizational donations relate to user accounts before connecting real data.

The normal admin route is temporarily open without authentication in development and shows only fictional data. Outside development it stays closed until real Board Member/Tech authorization is enforced on the server. The optional separate preview is also read-only, fictional, and disabled outside development. User Management and Finances links and editing workflows are not implemented.


The latest design request changes the donor directory into personal, About-style spotlights for major organizational supporters, rather than individual donors. The preview uses an explicit, fictional curated spotlight list and requires a Donor-role account with an organization. It does not infer inclusion from giving amount; the team must decide the actual eligibility, approval workflow, and data model once the ERD is available. Spotlight narratives and visual initials are illustrative; real stories, images, and permissions need to be supplied and verified. This remains an admin-only concept and is not a public donor page.


## Temporary development access

At the team's request, the common workspace guard permits unauthenticated navigation only in the Express development environment. The existing guard remains the integration point for real authentication and authorization, and workspace routes return 503 outside development. Development shortcuts make the workspaces easy to reach. This does not meet the class requirement for a secure login; it must be replaced before real staff or database data are exposed.
