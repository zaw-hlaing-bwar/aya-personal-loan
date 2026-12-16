# Personal Loan LOS

Loan origination system for an unsecured personal loan sold as a **pre-approved credit limit**.
The customer draws down later; drawdown and disbursement are outside this system.
There is no credit bureau, so creditworthiness comes from the bank's own data (core banking),
documents, guarantors and an internal negative list. See [PLAN.md](PLAN.md) for the design.

Stack: Node.js 24 + TypeScript + Express + MongoDB (backend), React + Vite (frontend).

## Run it locally

Prerequisites: Node.js 24 (pinned in `.nvmrc`) and MongoDB on `127.0.0.1:27017`.
The app uses its own databases, `personal_loan_los` and one `personal_loan_los_test_<pid>` per test run (dropped when the run ends; set `TEST_MONGO_URL` to use a fixed one), so it can share a MongoDB server with other projects.

```bash
nvm use             # switches this shell to Node 24 (from .nvmrc)
cp backend/.env.example backend/.env   # then set JWT_SECRET to a long random string
npm install
npm run seed        # demo users, employer master, product configuration v1
npm run demo        # optional: sample applications, limits, reviews and a pending change (empty database only)
npm run dev         # API on :4000, web on http://localhost:5173
npm test            # engine unit tests + end-to-end API tests (each run uses its own throwaway database)
```

Configuration lives in `backend/.env` (copy `backend/.env.example`).

Customer data comes from a built-in mock by default. Set `CORE_BANKING=ayapay` and `AYA_MONGO_URL` to read real customers, wallets and transactions from the AYAPay wallet database instead (read-only; the app keeps its own data in `MONGO_URL`). Tests always use the mock.

### Demo users (password `Password123`)

| User | Role | Does |
|---|---|---|
| `officer1`, `officer2` | Branch officer | Creates applications, uploads documents, submits, records customer acceptance (maker) |
| `bm1` | Branch manager | Approval step 1, verifies documents |
| `analyst1` | Credit analyst | Approval step 2, verifies documents, proposes limit review decisions |
| `cm1` | Credit manager | Approval step 3; approves review decisions; freezes or cancels limits |
| `head1` | Head of credit | Approval step 4 (above 5M); checker for configuration changes |
| `committee1` | Credit committee | Final step above 15M |
| `risk1`, `risk2` | Risk admin | Propose configuration, employer and negative-list changes; check each other's |
| `admin` | Administrator | Users, audit log |

### Dummy core banking customers

Use these NRCs on the *New application* screen (**Look up** prefills the form). Any other NRC is treated as new-to-bank.

| NRC | Scenario |
|---|---|
| `12/BAHANA(N)100001` | Payroll, government teacher, clean |
| `12/KAMAYA(N)100002` | Payroll, partner company, high income, card in good standing |
| `9/MAHTANA(N)100003` | Payroll, irregular salary, past 15-day arrear (referred) |
| `12/DAGAMA(N)100004` | Existing customer, steady inflows |
| `12/THAKATA(N)100005` | 45 days overdue now (auto-declined) |
| `5/MAYANA(N)100006` | Written-off loan (auto-declined) |
| `12/LAMANA(N)100007` | Low inflows (income knock-out) |
| `14/PATHANA(N)100008` | Account only ~3 months old (treated as new-to-bank) |
| `12/BAHANA(N)100013` | Payroll, government teacher, clean, no loan with the bank: kept out of the demo data so a live pre-assessment comes out eligible (mobile `09420000013`, payroll account `00000101301`) |
| `9/MAHTANA(N)100014` | Payroll, card paid 40 days late earlier this year, no application: a live pre-assessment is referred (mobile `09420000014`, payroll account `00000101401`) |

## How an application flows

1. **Officer (maker)** creates a draft, adds **at least one guarantor** (always required) and uploads the documents on the checklist. Which documents are required depends on the segment.
2. **Submit**: the system pulls core banking data, screens the applicant and guarantors (negative list, sanctions), runs the policy rules, scores and grades the applicant, and calculates the limit. Knock-outs are declined automatically.
3. **Step-by-step approval**: the tier is chosen by amount, and its steps run in order. Each approver can approve, return to the maker, or reject. Maker-checker is enforced throughout:
   - The maker can never approve.
   - One person can act on only one step.
   - Documents must be verified by someone other than the uploader before anyone approves.
   - Approvers may lower the limit, never raise it.
4. **Offer**: after final approval an offer is issued. The officer records the customer's acceptance.
5. **Credit limit**: on acceptance the limit is saved in the database (`creditlimits`) as `ACTIVE`, valid for 12 months. Credit managers can freeze or cancel it. An hourly job expires offers and limits.
6. **Periodic review** (every 30 days, run by an hourly job; credit staff can also run one on demand under *Limit reviews*):
   - The review takes fresh core banking data, re-screens the customer and guarantors, and recalculates grade and limit.
   - Severe findings (negative list, 30+ days overdue, salary stopped) **freeze the limit automatically**.
   - Anything else to act on (decrease, increase, unfreeze, freeze, cancel) is **proposed by a credit analyst and approved by a different credit manager or head of credit**. An increase needs the final approver of the new amount's tier.
7. **Renewal** (opens 60 days before expiry): a branch officer clicks *Start renewal* on the limit.
   - This creates a renewal application with the applicant, guarantors and documents copied. The copied documents must be verified again.
   - It goes through the normal assessment and approval steps.
   - On acceptance the old limit becomes `RENEWED`, and the new limit carries over the amount already drawn.
8. **Reports** (*Portfolio → Reports*): the live book by segment, grade, branch and employer tier; how much of each limit is used; applications and approval rate by month; decline reasons; review outcomes; a trend line from a daily snapshot; CSV downloads (audited). Branch staff see their own branch only.

## Pre-assessment

*Origination → Pre-assessment* gives a customer an indicative answer before a formal application. A branch officer enters the customer's own details (identity, job, payroll account, salary, existing payments, tenor) and records the customer's consent to check their records at the bank.

- It runs the same policy rules, scorecard and amount calculation as an application, on those details plus core banking data. Rules that need documents or guarantors (the HR letter, the document list, the guarantor) are not run: the result lists them as still to be checked.
- The result is **Eligible to proceed**, **Refer for review** or **Not eligible at this stage**, with an indicative amount range (product minimum up to the calculated eligible amount) and the reasons. Knock-outs show the customer message of their reject code, in English or Myanmar.
- It is not a credit decision: nothing goes for approval, and no application is created. Each check is saved (`preassessments`) with its inputs, result and configuration version, and written to the audit log.
- **Start formal application** opens the new application form prefilled. The application records which pre-assessment it came from, and the pre-assessment links to the application.

## Myanmar language

- Use the **English / မြန်မာ** switch at the bottom of the menu (or on the login page). The choice is remembered in the browser.
- NRCs can be typed in Myanmar script, for example `၁၂/ဗဟန(နိုင်)၁၂၃၄၅၆`. The form shows how it will be saved (`12/BAHANA(N)123456`). The English form is what is stored and searched. Searching by a Myanmar NRC also works. Keyboards must type Unicode, not Zawgyi.
- Translations are in [`frontend/src/lib/my.ts`](frontend/src/lib/my.ts), keyed by the English text. `npm run check:i18n -w frontend` lists any screen text that has no translation. The Myanmar text is a draft and needs review before branch rollout.

## Configuration (maker-checker)

Everything in the credit policy is configurable and versioned: limits, segment caps, DBR caps, haircuts, pricing, guarantor rules, document checklist, policy rules, scorecard, decision matrix and approval tiers and steps. A risk admin proposes a change. A **different** risk admin or the head of credit approves it, and only then does it take effect as a new version. Each assessment records the configuration version it used. Employer master and negative-list changes follow the same flow.

Risk admins edit the settings in forms (*Product & policy → Change settings*). The server checks the draft as they type. The **Impact preview** tab replays recently assessed applications through the current and the proposed settings, and shows which decisions, grades, limits and approval tiers would change. The checker can run the same preview before approving.

Starting values are placeholders in [`defaultProductConfig.ts`](backend/src/modules/config/defaultProductConfig.ts) for the Risk team to replace.

## Code map

```
backend/src/
  modules/assessment/engine.ts      pure decision engine: segment, income, rules, scorecard, limit, recommendation
  modules/assessment/features.ts    behavioural features derived from core banking data
  modules/corebanking/              CoreBankingAdapter interface + MOCK adapter with dummy data
  modules/screening/                negative list + MOCK sanctions screening
  modules/applications/             intake, guarantors, documents, submission
  modules/preAssessments/           indicative eligibility check before a formal application (no application is created)
  modules/approvals/                step-by-step approval chain (maker-checker)
  modules/creditLimits/             offer acceptance, limit save, freeze/cancel, expiry job, renewal
  modules/reviews/                  periodic review: pure decision engine + maker-checker service
  modules/changeRequests/           maker-checker for configuration and master data
  modules/config/                   product configuration schema (zod), defaults, data-field catalogue, proposal checks, impact preview
  modules/reports/                  dashboard summary, portfolio reports, daily snapshots, CSV extracts
  models/                           Mongoose models
frontend/src/
  pages/, components/application/   staff portal
```

## Before production

- Replace the mock core banking and sanctions adapters with real integrations.
- Replace local-disk document storage ([`storage.ts`](backend/src/modules/documents/storage.ts)) with object storage.
- Connect login to the bank's directory/SSO, and set `JWT_SECRET`.
- Have Risk set the real policy values. The numbers seeded today are placeholders.
- Run MongoDB as a replica set and add backups. Consider multi-document transactions around offer acceptance.
