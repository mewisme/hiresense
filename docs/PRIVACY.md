# Privacy and AI data lifecycle

HireSense treats CV files, extracted CV text, evidence snippets, parsed resume structures, matching results, and embeddings as sensitive candidate data. Access is governed by the authorization matrix in `docs/AUTHORIZATION.md`; there is no public arbitrary vector lookup.

## Access boundaries

- candidates can access only their own resume/application-derived data;
- recruiters can access an application CV/evidence only through an active membership in the company that owns the application job;
- candidate-facing matching responses omit recruiter diagnostics and internal notes;
- persisted vectors are internal implementation data and are never returned by public NestJS controllers;
- the FastAPI embedding primitive is internal-network only in production.

## Derived AI retention and deletion

Derived data must not outlive the source data indefinitely. Resume parse runs, extracted evidence, resume embeddings, and match results are logically owned by the referenced resume/application. Job intelligence and job embeddings are logically owned by the referenced job version.

The current product uses soft deletion for user-visible resume/job records and does not expose a destructive account/company hard-delete endpoint. Therefore soft deletion does not currently imply physical erasure of historical AI artifacts. Any future account/company erasure workflow must be explicit and transactional: revoke sessions first, remove or anonymize direct identifiers, delete source file objects, then delete dependent resume/application/job AI artifacts and embeddings. Audit events should retain action metadata without retaining deleted CV contents.

Database cascades are intentionally limited to clearly dependent child records such as application history/interviews/match results and parse-run children/embeddings. User/company roots are not broadly cascade-deleted, preventing an accidental root delete from silently destroying unrelated historical records. A future hard-delete feature must include dedicated integration tests for every affected relation before enabling it.

## Matching input policy

Matching and ranking may use job requirements and job-version attributes plus candidate skills, work experience, education, and evidence needed to substantiate those qualifications. They must not intentionally use protected or identity attributes such as name, email, phone number, photo, date of birth/age, gender/sex, race/ethnicity, religion, disability/medical status, marital/family status, sexual orientation, or political/union affiliation.

Current baseline/hybrid scoring is composed from skill, semantic-skill evidence, experience, and education components. Candidate profile identity/contact fields are not scoring components. New matching/recommendation features must document any new input field and add regression coverage proving protected attributes are excluded before production use.

## Upload validation and malware strategy

Resume upload is currently restricted to 10 MB PDF input. The API validates presence, non-empty content, `.pdf` filename, allowed MIME type, and `%PDF-` file signature before storage/processing. This rejects common disguised-file mistakes but is not an antivirus scanner.

The current threat model does not execute embedded PDF code; processing is server-side text/document parsing in isolated application containers. If HireSense adds public document sharing, browser rendering of untrusted uploads, office/archive formats, or third-party file forwarding, malware scanning becomes mandatory before the file can transition to an active/servable state. The preferred design is quarantine -> scanner -> active/rejected, with scan result metadata and no public access to quarantined objects.

## Browser auth, CORS, sessions, and tokens

CORS is explicit-origin allowlisted, rejects wildcard/credential-bearing malformed origins, and does not enable credentialed cross-origin requests. Browser API authentication currently uses the `Authorization` header rather than cookies. Access and refresh JWTs use distinct required signing secrets; refresh tokens are hashed in PostgreSQL, rotated on refresh, and tied to revocable server-side sessions.

The remaining browser-token risk is refresh-token storage in `localStorage`: same-origin XSS could exfiltrate it. A future auth hardening change should move the refresh credential to an HttpOnly, Secure, appropriately SameSite-scoped cookie (or equivalent protected storage) while preserving refresh rotation/replay protection. Until that migration is implemented, CSP/XSS prevention and dependency hygiene are part of the token threat model.

## Tracing decision

Distributed tracing is not enabled in P13. Request IDs already correlate web/API/AI/worker failures, and the current service graph is small enough that metrics plus structured logs provide the required diagnosis path without collecting additional high-cardinality or sensitive trace payloads. Revisit tracing only when multi-hop latency/root-cause analysis cannot be resolved with the existing telemetry.
