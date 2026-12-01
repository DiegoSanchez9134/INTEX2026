# Requirements and decisions

## Navigation contract

Public: Home, About, Get Involved. Privacy and account access are utility pages. Admin: Overview, Projects, User Management, Donor Page, Finances, Edit Page, Communications. Field: Home, Projects, Reporting, with project details as a child. Admin and field routes remain inaccessible until secure access is implemented.

## Decisions against the original client wishlist

| Decision | Problem addressed | Status |
| --- | --- | --- |
| Keep programs and accountability within About rather than adding public tabs | A small, consistent navigation helps visitors find SRCA's work | Page structure in place; verified details pending |
| Keep donor information in Get Involved and the admin Donor Page | Separates public partnership pathways from private account and ledger data | Structure only |
| Use the team's Tech / Board Member / Field Staff hierarchy rather than the original admin / editor / viewer labels | Aligns permissions with the team's field and board workflows | Planned; no access enabled |
| Keep account management distinct from inquiries rather than using the user directory as a CRM | A public inquiry should not create an account or grant permissions | Planned; both services unavailable |
| No payments, university applications, or standalone map pages | Focus the first delivery on communication and reliable field reporting | Deferred by V13 |
| No public photos until consent is confirmed | Protect people pictured, especially children | Illustration placeholder in use |

## Status and evidence

| Requirement | Status / evidence |
| --- | --- |
| Express, EJS, public routes and responsive shared layout | Initial implementation; see automated route checks |
| Admin and field route/template hierarchy | Skeleton only; routes fail closed |
| PostgreSQL, normalized schema, ERD and IS 402 workbook | Not supplied; team design and implementation pending |
| Secure login, signup, role checks, sessions, MFA, CSRF, audit | Not implemented; no private access or state-changing forms enabled |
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
