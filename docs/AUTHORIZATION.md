# Authorization matrix

This matrix documents the current API authorization boundary. Role checks are enforced by `@Auth(...)`/`RolesGuard`; ownership and tenant checks remain service/repository responsibilities so route role alone never grants cross-user or cross-company data access.

| Surface                                | Role               | Scope / additional authorization                                                                                                              |
| -------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Public jobs                            | Public             | Published job projection only.                                                                                                                |
| Auth register/login/refresh            | Public             | Credential/token validation only.                                                                                                             |
| Auth me/logout                         | Authenticated      | Current authenticated session/user only.                                                                                                      |
| Skill taxonomy read                    | Authenticated      | Canonical active taxonomy.                                                                                                                    |
| Skill creation                         | ADMIN              | Global ADMIN role.                                                                                                                            |
| Candidate profile                      | CANDIDATE          | Current candidate profile only.                                                                                                               |
| Resumes / resume parsing               | CANDIDATE          | Resume and version must belong to current candidate profile.                                                                                  |
| Candidate applications                 | CANDIDATE          | Application must belong to current candidate profile; foreign IDs resolve as not found.                                                       |
| Candidate interviews / activity        | CANDIDATE          | Application must belong to current candidate; recruiter-only actor/note fields are omitted.                                                   |
| Candidate matching read                | CANDIDATE          | Application must belong to current candidate; diagnostics are omitted from candidate projection.                                              |
| Company profile                        | RECRUITER or ADMIN | Active company membership is required for reads; mutation permissions are narrowed by company role in the service layer.                      |
| Managed jobs / job intelligence        | RECRUITER          | Active authorized membership in the path company and job ownership by that company.                                                           |
| Recruiter applications / resume access | RECRUITER          | Active company membership; application/job/resume target must belong to the same company. REVIEWER access is limited to supported read paths. |
| Recruiter interviews / activity        | RECRUITER          | Active authorized company membership and application ownership by that company.                                                               |
| Recruiter matching                     | RECRUITER          | Active authorized company membership and application ownership by that company.                                                               |
| Admin operations                       | ADMIN              | Global ADMIN role. Sensitive user/company status mutations require explicit confirmation + reason and are audit logged atomically.            |

## Required regression coverage

The authorization boundary is considered incomplete unless these regressions remain covered:

- candidate-owned resources reject another candidate's application/resume/interview identifiers;
- recruiter resources do not reveal or mutate another company's application/job/resume data;
- inactive or unauthorized company memberships are rejected before tenant data lookup/mutation;
- ADMIN controllers require the global ADMIN role and `RolesGuard` rejects role mismatch;
- candidate projections omit recruiter-only identity, internal notes, and matching diagnostics where applicable.

Existing focused coverage lives in `applications.service.spec.ts`, `resumes.service.spec.ts`, `interviews.service.spec.ts`, `company-access.service.spec.ts`, `admin.controller.spec.ts`, and `roles.guard.spec.ts`. New protected endpoints must extend this matrix and add the corresponding ownership/isolation regression before the endpoint is considered complete.
