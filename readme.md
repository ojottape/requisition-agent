# Purchase Requisition Agent

[![CI](https://github.com/ojottape/requisition-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/ojottape/requisition-agent/actions/workflows/ci.yml)

A purchase requisition app built with **SAP CAP (Node.js)** and **SAP Fiori elements**, with an **AI reviewer** that reads each requisition and gives a second opinion to the approver.

The AI advises. It never blocks the process: the decision is always made by a person.

The business side (AS-IS and TO-BE process, fit-gap against SAP S/4HANA, KPIs, risks) is in [docs/process.md](docs/process.md).

![List report](docs/screenshots/list-report.png)

## The problem

In many companies a purchase requisition goes to an approver with missing quotes, a vague justification or a date that the supplier cannot meet. The approver sends it back, the requester fixes it, and days are lost.

This app does two things about it:

1. **Rules on submit.** Eight business rules (R1 to R8) are checked by the server. A requisition that breaks a rule cannot be submitted, and the user sees all the reasons at once.
2. **AI review.** After a requisition passes the rules, an AI model reads it with its attachments (quotes, specs) and writes a recommendation, a confidence value, a summary and a list of risks. The approver sees this next to the requisition.

## Process

```mermaid
stateDiagram-v2
    [*] --> DRAFT: requester creates
    DRAFT --> IN_REVIEW: submit (R1-R5 pass)
    RETURNED --> IN_REVIEW: submit again
    IN_REVIEW --> PENDING_APPROVAL: AI review done or failed
    PENDING_APPROVAL --> APPROVED: approve, then created in S/4HANA
    PENDING_APPROVAL --> REJECTED: reject (comment)
    PENDING_APPROVAL --> RETURNED: return (comment)
    APPROVED --> [*]
    REJECTED --> [*]
```

After approval, the requisition is created in SAP S/4HANA through the standard purchase requisition API. If that call fails, the approval stays and the approver can retry the transfer.

If the AI call fails, the review is stored as `FAILED` and the requisition still goes to the approver.

## Business rules

| Rule | When | Check |
|---|---|---|
| R1 | Submit | At least one item. Every item has quantity and unit price above 0. |
| R2 | Submit | Justification has at least 50 characters. |
| R3 | Submit | A total above 5,000 needs at least 3 quotes attached. |
| R4 | Submit | Needed-by date is set and at least 7 days from today. |
| R5 | Submit | An approver is picked automatically: the smallest approval limit that covers the total. |
| R6 | Decision | A requester cannot decide on their own requisition. |
| R7 | Decision | Only the assigned approver can decide. |
| R8 | Decision | Reject and return need a comment. |

The rules are pure functions in [`srv/lib/rules.js`](srv/lib/rules.js). They report every broken rule, not only the first one. Error messages are translated (English and Portuguese).

Every change is written to an audit log: create, submit, AI review and each decision, with user and time.

## Architecture

```mermaid
flowchart LR
    subgraph UI["Fiori elements app (SAPUI5)"]
        LR[List Report]
        OP[Object Page]
    end

    subgraph CAP["SAP CAP service (Node.js)"]
        OD["OData V4<br/>/odata/v4/requisition"]
        H["Handlers<br/>draft, actions, auth"]
        R["Rules R1-R8<br/>pure functions"]
        AI["AI review layer<br/>retry + JSON check"]
    end

    subgraph REV["AiReviewer (pluggable)"]
        M[MockReviewer]
        C[ClaudeReviewer]
        G["SapGenAiHubReviewer<br/>(planned)"]
    end

    DB[(SQLite<br/>HANA Cloud on BTP)]
    S4["SAP S/4HANA<br/>API_PURCHASEREQ_PROCESS_SRV"]

    LR & OP --> OD --> H
    H --> R
    H --> AI --> M & C & G
    H --> DB
    H -- after approval --> S4
```

- **Data model** ([`db/schema.cds`](db/schema.cds)): requisitions, items, attachments, AI reviews, audit log, approval limits and a translated status code list.
- **Service** ([`srv/requisition-service.cds`](srv/requisition-service.cds)): one OData V4 service with the actions `submit`, `approve`, `reject`, `return` and `retryTransfer`, and the functions `kpis()` and `me()`. Requisitions are draft-enabled, so the UI edits a draft and saves it in one step.
- **Authorization**: two roles, `Requester` and `Approver`. The server checks roles, ownership and status on every call. The UI only hides what a user cannot do.
- **AI layer** ([`srv/ai/`](srv/ai)): one interface, `review(requisition) -> text`. The layer builds the prompt, calls the reviewer, checks that the answer is valid JSON with the expected fields and retries once if it is not. Which reviewer runs is a configuration setting.
- **S/4HANA integration** ([`srv/s4/transfer.js`](srv/s4/transfer.js)): after approval, a deep insert into `A_PurchaseRequisitionHeader` of `API_PURCHASEREQ_PROCESS_SRV` creates the purchase requisition; its number is stored on the requisition. Locally the API is mocked from a subset model in [`srv/external/`](srv/external) (`cds watch` and the tests start the mock). To connect a real system, import the full EDMX with `cds import` and add a destination.
- **UI** ([`app/requisitions/`](app/requisitions)): a Fiori elements V4 app (List Report and Object Page) built only from CDS annotations, with labels in English and Portuguese.
- **Process insights** ([`app/insights/`](app/insights)): cycle time, first-time-right rate, approval rate, agreement between approvers and the AI, and S/4HANA transfer rate. Computed in [`srv/lib/kpis.js`](srv/lib/kpis.js); definitions in [docs/process.md](docs/process.md#7-kpis).

## Screenshots

**Object page.** The header shows status, total and approver. Approve, return and reject are active only for the assigned approver.

![Object page](docs/screenshots/object-page.png)

**AI review and history.** The recommendation is shown in green (approve) or orange (needs attention), with the risks found.

![AI review](docs/screenshots/ai-review.png)

**Process insights.** Opened from the "Insights" link in the header. The sample data includes a history of past requisitions.

![Process insights](docs/screenshots/insights.png)

## About the AI reviewers

| Reviewer | Status | Notes |
|---|---|---|
| `MockReviewer` | Default, used in the demo and tests | Deterministic answers built from simple checks. No cost, no network. |
| `ClaudeReviewer` | Implemented and unit-tested with a stubbed client | Uses the Anthropic API (`claude-opus-5-5`). Not used in the demo, because it needs a paid API key. |
| `SapGenAiHubReviewer` | Planned | Runs on SAP AI Core / Generative AI Hub on SAP BTP. |

The API key is read from the environment variable `ANTHROPIC_API_KEY`. It is never stored in the repository.

## Run it locally

Requirements: Node.js 22.12 or later.

```bash
npm install
npm run watch
```

Open <http://localhost:4004/requisitions/webapp/index.html>. The browser asks for a user; the password is empty.

| User | Roles | Use it to |
|---|---|---|
| `alice` | Requester | Create and submit requisitions |
| `dave` | Requester | A second requester |
| `bob` | Approver | Decide on totals up to 5,000 |
| `carol` | Requester, Approver | Decide on totals up to 50,000 |

To log in as another user, use a private browser window.

The app shows Portuguese or English depending on the browser language.

To run with the Claude reviewer (needs a key):

```bash
export ANTHROPIC_API_KEY=...   # PowerShell: $env:ANTHROPIC_API_KEY="..."
npm run watch:claude
```

## Tests

```bash
npm test
npm run lint
```

The tests use `@cap-js/cds-test` and Jest. They run over HTTP against an in-memory database and cover:

- every rule, R1 to R8, with the error code returned;
- status changes, roles and ownership;
- the Fiori draft flow (create, edit, save, submit);
- the AI layer: valid and invalid answers, retry, failure, and that a failed review does not block the process;
- the S/4HANA transfer: payload, success, failure and retry;
- the KPI definitions.

[`test/requests.http`](test/requests.http) has ready-made calls for the VS Code REST Client.

## Reading the code

Suggested order:

1. [`db/schema.cds`](db/schema.cds): the data model. The calculated fields at the end of `Requisitions` drive what the UI shows per user.
2. [`srv/lib/rules.js`](srv/lib/rules.js): rules R1 to R8 as pure functions, easy to test alone.
3. [`srv/requisition-service.js`](srv/requisition-service.js): the handlers. Draft handling, edit guard, `submit` and the decision actions.
4. [`srv/ai/review.js`](srv/ai/review.js) and [`srv/ai/prompt.js`](srv/ai/prompt.js): how an answer from any model is checked before it is stored.
5. [`app/requisitions/annotations.cds`](app/requisitions/annotations.cds): the whole UI, declared with annotations.
6. [`test/requisition.test.js`](test/requisition.test.js): the behaviour, rule by rule.

Design decisions:

- **Rules outside the service.** The rules have no database or request access. The service loads the data, calls the rules and reports every error at once.
- **Roles checked in handlers, not with `@requires`.** This returns a specific, translated reason (for example R6) instead of a plain 403.
- **The AI cannot block the process.** Its answer is validated against a JSON schema and retried once. Any failure is stored as `FAILED` and the requisition moves on.
- **The reviewer is pluggable.** One method, `complete({ system, user, schema })`. The mock implements it without network, so the tests are fast and deterministic.
- **The UI decides nothing.** Fields like `canDecide` only enable buttons. The server checks the same rules on every call.

## Project structure

```
app/requisitions/      Fiori elements app and UI annotations
db/schema.cds          data model
db/data/               sample data (CSV)
srv/                   service definition and handlers
srv/lib/rules.js       business rules R1-R8
srv/ai/                AI review layer and reviewers
srv/s4/                S/4HANA transfer
srv/external/          S/4HANA API model (subset) and its local mock
srv/lib/kpis.js        process KPIs
app/insights/          process insights page
docs/process.md        process design, fit-gap, KPIs
_i18n/                 labels and messages (EN, PT)
test/                  automated tests and HTTP requests
```

## Roadmap

- Deploy to SAP BTP (Cloud Foundry) with SAP HANA Cloud, XSUAA and a destination to S/4HANA.
- `SapGenAiHubReviewer` using SAP Generative AI Hub.
