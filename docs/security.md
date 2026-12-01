# Security and data notes

This phase accepts no account credentials, inquiries, financial records or field reports. All `/admin`, `/field`, and `/profile` routes return 503 until real authentication and authorization are implemented; there is no demo bypass. Static files are limited to `public/`, so the prototype, source documents and templates are not served as files.

Before staff access: implement password hashing, session regeneration, persistent session storage, secure cookies, CSRF protection, rate limiting, server-side permission and object checks, staff MFA, audit logging, and tests for privilege escalation. Never use a client-selected role as authorization. Database credentials must come from environment configuration and the deployment's Secrets Manager integration, not source control. Use parameterized PostgreSQL queries and preserve historical records on account deletion.

Before accepting data: approve a privacy policy and retention rules; implement explicit contact and media consent including guardian consent for children; verify photos before publication. Implement encryption in transit, least-privilege database access, backup/restore and incident procedures. Offline drafts must be isolated by account and must not expose private cached responses. These safeguards are planned, not implemented or verified.
