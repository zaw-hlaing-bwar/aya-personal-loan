# Personal Loan LOS — Implementation Plan

**Status:** Decisions confirmed (see section 8), build started
**Scope:** Loan Origination System (LOS) for an unsecured personal loan, sold as a **pre-approved credit limit**. The customer draws down later. Drawdown, disbursement and repayment servicing are out of scope.

---

## 1. Problem and constraints

| Constraint | What it means for the design |
|---|---|
| No centralized credit bureau | We cannot buy a score or see debts at other lenders. Creditworthiness must come from **the bank's own data, documents the customer provides, and alternative data**. |
| No past performance data to start with | The first scorecard is an **expert (judgmental) scorecard** with configurable weights. It is recalibrated once real repayment data builds up. |
| Pre-approved limit model | The LOS outputs an **approved, activated limit** with an expiry date. It hands that limit to the loan management / core banking system, which handles drawdowns. |
| Debts at other lenders are unknown | Affordability uses income we can verify, obligations the customer declares, and obligations visible inside the bank, with a conservative buffer added. |

## 2. Where the credit signal comes from (replacing the bureau)

Applicants are split into segments. Each segment has its own rules and limit caps, because the data we hold differs a lot between them.

| Segment | Main data sources | Risk stance |
|---|---|---|
| **A. Payroll customers** (salary credited to the bank, employer under an agreement with the bank) | Salary credit history, employer tier, length of service, employer confirmation | Highest limits, mostly automated decisions |
| **B. Existing-to-bank (ETB)** (current/savings account holders, no payroll) | Account inflows/outflows over 6–12 months, average balance, account tenure, past loan/card/overdraft behaviour at the bank, wallet activity | Medium limits, automated with referral bands |
| **C. New-to-bank (NTB)** | Payslips, employment letter, statements from other banks, guarantor(s), household registration and ward administrator recommendation | Lowest limits, always checked by an underwriter at first |

**Internal data assets we must build** (these stand in for the bureau over time):
- **Internal negative list:** past defaulters, write-offs, fraud cases and court cases, keyed by NRC, phone and account.
- **Internal exposure view:** every product a customer holds at the bank (loans, cards, overdrafts, guarantees given), linked through a single customer ID and NRC.
- **Employer master:** an employer registry with a tier (government, listed company, partner MOU, SME, other) and a cap per employer.
- **Application history:** previous applications, declines and reasons, used for velocity checks and fraud detection.
- **Performance data store:** a snapshot of every decision with all its inputs, so the scorecard can be recalibrated later against actual repayment.

## 3. End-to-end flow

```
Application + Guarantor(s) + Docs (maker) ─► Submit
        ▼
   Assessment (system): Data Enrichment ─► Screening ─► Rules ─► Scoring ─► Limit & Pricing ─► Recommendation
        ▼
   Knock-out failed? ──yes──► Auto-Decline (reason codes; can be switched off in config)
        │ no
        ▼
   Step-by-step approval chain (tier chosen by limit amount, steps configurable)
     Step 1 ─► Step 2 ─► … ─► Final step      each step: Approve / Return to maker / Reject
        ▼                                    a user can act on only ONE step of an application,
   APPROVED                                   and the maker can never approve
        ▼
   Offer ─► Customer acceptance ─► Credit limit saved in the database (ACTIVE)
        ▼
   Limit lifecycle: expiry, freeze, cancel
```

There is **no straight-through approval**: every application that passes knock-outs goes through the human approval chain. The system's grade and recommendation guide the approvers.

### 3.1 Application states
`DRAFT → PENDING_APPROVAL → (APPROVED | DECLINED | RETURNED) → OFFERED → (ACCEPTED → LIMIT_ACTIVE | OFFER_EXPIRED | OFFER_REJECTED)`, plus `WITHDRAWN` from any state before approval. `RETURNED` goes back to the maker, who edits and resubmits. Resubmitting re-runs the assessment and starts a new approval round.

Every state change is stored with who made it, when and why. Nothing is overwritten.

## 4. Functional modules

### M1. Application intake
- Channels: branch staff portal (first phase), then an API for the mobile/internet banking app.
- Data captured: personal details, NRC, contact, address, employment, income, declared obligations, requested limit, purpose, guarantor(s) where the segment needs them.
- Duplicate check on NRC and phone. Only one active application per customer.

### M2. KYC and documents
- Document checklist driven by segment and product: NRC front and back, household registration, payslips, employment letter, bank statements, guarantor NRC.
- Document upload, versioning, and a verification status for each document (pending, verified, rejected).
- Name and NRC screening against sanctions lists, the PEP list and the internal watchlist.
- NRC format validation (state/township/type/number).

### M3. Data enrichment
- Pulls from core banking: customer profile, account transactions, balances, existing facilities, past delinquency.
- Derives features: average monthly inflow, how regular salary credits are, how volatile the balance is, months of history, max DPD on internal products, total internal exposure.
- Adapter interface for each source, so a bureau, telco or wallet source can be added later **without changing the decision logic**.

### M4. Rules engine (eligibility and knock-outs)
- Configurable, versioned rule sets. A risk team admin can change thresholds with maker-checker approval, without a code deploy.
- Example knock-outs: age outside 21–60 (or the retirement age), on the internal negative list, sanctions hit, minimum income not met, employment under N months, current DPD > 0 on any internal facility.
- Every rule result is stored with the application, for audit and to produce decline reasons.

### M5. Scoring
- **Phase 1: expert scorecard.** Weighted attributes (segment, employer tier, tenure, income stability, account behaviour, internal repayment history, age, residence stability, guarantor strength). Output is a score and a **risk grade A–E**.
- Scorecards are versioned. Each decision records the scorecard version used.
- **Later: data-driven scorecard** (logistic regression on internal performance data), deployed champion/challenger against the expert scorecard.

### M6. Limit and pricing
- `Approved limit = min(product max, segment cap, employer cap, income multiple × grade factor, affordability-based limit)`
- **Affordability:** DBR = (monthly obligations, declared + internal + the new facility's estimated instalment at full draw) / verified net income. Must be ≤ a DBR cap that is configurable per grade.
- Because debts at other lenders cannot be seen, add a **haircut** on income or a **buffer** on obligations (configurable).
- Pricing: interest rate by grade within the regulatory cap. Fees are configurable. Limit validity defaults to 12 months.

### M7. Decision and underwriting workbench
- Decision matrix: grade gives a system recommendation (approve, refer or decline). Knock-out failures auto-decline. Everything else goes to the human approval chain.
- Underwriter workbench: the full application view, enriched data, rule and score results, documents, notes, and override with a mandatory reason code.
- **Authority matrix:** approval level by limit amount (for example officer, branch manager, credit committee). Maker-checker is enforced: the person who submits cannot approve.
- Return-for-information loop back to the branch or customer.

### M8. Offer and acceptance
- Generates the offer letter: limit, rate, fees, validity, terms and conditions.
- Customer acceptance: in-branch signature capture, or OTP acceptance in the app. The offer expires after N days.

### M9. Limit activation and hand-off
- Creates a **credit limit record** (limit, available amount, expiry, grade, rate) and publishes it to the LMS/core over an API or event.
- The LOS keeps the record of the approved limit. The LMS/core keeps utilisation.

### M10. Limit lifecycle
- **Periodic review.** Each active or frozen limit is reviewed every N days (configurable), or on demand by credit staff. The review:
  - pulls fresh core banking data and re-screens the customer and guarantors
  - re-runs the scorecard and limit calculation using the original application data
  - evaluates the configurable **review rules**. `FREEZE` rules freeze the limit automatically (configurable), and `REVIEW` rules need a human decision.
  - recommends one of: no change, decrease, increase, freeze, unfreeze or cancel. An increase needs a good grade, a minimum time on book and a capped size; all of these are configurable.
- **Review decisions use maker-checker.** A credit analyst proposes the action, and a different credit manager or head of credit approves it. An increase must be approved by someone holding the final approval role for the new amount's tier. Reviews that need no decision close automatically.
- **Renewal.** It opens a configurable number of days before expiry. A branch officer starts a renewal application, pre-filled from the original, with guarantors and documents copied; the documents must be verified again. It goes through the full assessment and step-by-step approval. On acceptance the old limit becomes `RENEWED`, and a new limit replaces it with the drawn amount carried over.
- **Expiry job:** expires offers and limits and closes reviews of limits that are no longer live.

### M11. Admin and configuration
- Products, segments, document checklists, the employer master, rule sets, scorecards, the decision matrix, the authority matrix, pricing grids, users, roles and branches.
- Every configuration change goes through maker-checker and is versioned.

### M12. Reporting and MIS
- Pipeline and turnaround time, approval/decline rates by reason, override rates, portfolio by grade, segment and employer, and exposure concentration.
- **Performance data mart** (decision snapshot plus later DPD) to recalibrate the scorecard.

## 5. Non-functional requirements
- **Security:** RBAC by role and branch, PII encrypted at rest (NRC, phone, income), TLS, masked display, field-level audit.
- **Auditability:** immutable audit log for applications, decisions and configuration. Every decision can be reproduced from the stored inputs and the versions used.
- **Compliance:** the regulatory interest cap and other rules are configurable. Data retention policy. Consent captured for data use.
- **Integration:** core banking, sanctions screening, SMS/OTP and document storage, all behind adapters (with mocks for development).
- **Availability and performance:** auto-decision in under 5 seconds once data is enriched.
- **Localisation:** English and Myanmar (Unicode) UI, MMK currency, Myanmar NRC format.

## 6. Architecture (confirmed)

| Layer | Choice |
|---|---|
| Backend | Node.js 24 LTS + TypeScript, Express 5, modular monolith (`backend/`) |
| Database | MongoDB (Mongoose 9). Rule, score and decision snapshots are stored as embedded documents |
| Validation | zod 4 on every request body |
| Rules/scoring | In-house engine. Rules, scorecard, limits, pricing and the approval chain live in a **versioned product configuration** document |
| Workflow | State machine in code |
| Staff UI | React 19 + TypeScript + Vite (`frontend/`) |
| Documents | Local disk storage behind a storage interface (replace with object storage later) |
| Core banking | **Mock adapter with dummy data** behind a `CoreBankingAdapter` interface |
| Hand-off | **Saved in MongoDB** (`creditlimits` collection). No external system yet |
| Auth | JWT + bcrypt, role-based access (swap for bank AD/SSO later) |

**Core entities:** Customer, Application, Applicant, Guarantor, Employer, Document, KycCheck, EnrichedData, RuleSetVersion, RuleResult, ScorecardVersion, ScoreResult, Decision, Approval, Offer, CreditLimit, LimitEvent, AuditLog, User/Role/Branch, ProductConfig.

## 7. Delivery phases

| Phase | Scope | Exit criteria |
|---|---|---|
| **0. Foundations** (1–2 wks) | Repo, stack, CI, auth/RBAC, audit log, core data model, mock core banking adapter | Can log in, roles enforced, audit written |
| **1. Intake + KYC** (2–3 wks) | M1, M2, employer master, internal negative list | Branch can create an application and upload and verify documents |
| **2. Decision engine** (3–4 wks) | M3 (mocked), M4, M5 expert scorecard, M6 limit/DBR, decision matrix | Application is auto-graded with a limit, and the decision can be reproduced |
| **3. Underwriting & approval** (2–3 wks) | M7 workbench, authority matrix, maker-checker, overrides | Referred cases are approved or declined through the right levels |
| **4. Offer → limit active** (2 wks) | M8, M9, hand-off contract to the LMS | End-to-end: application to active limit |
| **5. Admin & config UI** (2 wks) | M11 with versioning and maker-checker | Risk team changes thresholds without a deploy |
| **6. Lifecycle & MIS** (2–3 wks) | M10, M12, performance data mart | Renewal and review jobs run, reports available |
| **7. Real integrations & UAT** | Replace mocks with core banking, screening and SMS. Security testing, parallel run | Sign-off from Risk, Compliance and IT |
| **Later** | Mobile/API channel, data-driven scorecard, champion/challenger, alternative data (telco, wallet) | |

Testing throughout: unit tests on rules, scoring and limit maths (table-driven), integration tests on the workflow, and a golden test set of sample applicants with expected grades and limits agreed with Risk.

## 8. Decisions

| Question | Decision |
|---|---|
| Tech stack | Node.js, MongoDB, React |
| Core banking | Dummy data for now, behind an adapter so the real system can be plugged in later |
| Launch segments | All customers: payroll, existing-to-bank and new-to-bank |
| Product parameters | Fully configurable (limits, caps, pricing, DBR, haircuts, rules, scorecard, approval chain), versioned |
| Guarantors | **Always required** for every segment. Minimum count and guarantor eligibility rules are configurable |
| Approval authority | **Maker-checker plus a step-by-step approval chain** before final approval. Tiers by amount, ordered steps by role, all configurable. **Changes to the configuration itself also go through maker-checker** (product config, employer master, negative list) |
| Hand-off | Save the active credit limit in the database |
| Existing negative data | None. The internal negative list starts empty and is built through the admin screens (with maker-checker) |

Still open, not blocking: which sanctions/AML tool to integrate with (mocked for now), and the customer mobile channel (staff portal first).

## 9. Build status (2026-12-15)

| Phase | Status |
|---|---|
| 0. Foundations (auth/RBAC, audit log, data model, mock core banking) | Done |
| 1. Intake + KYC (applications, guarantors, documents, negative list, employer master) | Done |
| 2. Decision engine (enrichment, rules, expert scorecard, limit/DBR, recommendation) | Done |
| 3. Step-by-step approval with maker-checker | Done |
| 4. Offer → limit saved in the database | Done |
| 5. Configuration with maker-checker and versioning | Done: form-based settings editor (all sections, rule builder on a catalogue of data fields, live server checks with errors and warnings, draft kept in the browser, before/after view for the checker, **impact preview** that replays recent applications through current vs proposed settings for maker and checker); JSON editing kept as a fallback |
| 6. Lifecycle & MIS | Done: expiry job, freeze/unfreeze/cancel, **periodic review** (auto-freeze, maker-checker decisions), **renewal**, dashboard lifecycle figures, **portfolio reports** (live book by segment/grade/branch/employer tier, utilisation bands, application flow and approval rate by month, decline reasons, review outcomes, daily snapshots for trends, audited CSV extracts scoped by branch). Not yet: repayment performance (arrears/vintage), which needs servicing data |
| 7. Real integrations & UAT | Not started (core banking, AML screening, SSO, object storage) |
| Pre-assessment (added 2026-12-15) | Done for the staff portal: indicative eligibility before a formal application, with customer consent, on the same rules, scorecard and amount calculation as an application (document and guarantor rules left for the formal application); outcome, indicative range and reason codes; saved and audited; hand-off to a prefilled application that links back. Not yet: a customer self-service channel, and funnel reporting (pre-assessment to application conversion) |

Myanmar language: done for the branch screens (menu, login, applications list, new application, applicant form, guarantors, documents, offer, status labels), with an English/Myanmar switch; texts are keyed by English, so untranslated screens (head-office settings, reports, reviews) show English. NRCs can be typed in Myanmar script and are stored in the English form. **The Myanmar text is a draft for Operations/Compliance to review.**

Also not yet done: customer mobile channel; township codes are not checked against an official list (to come with core banking integration).
