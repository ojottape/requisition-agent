# Purchase requisition approval: process design

This document describes the business process behind the app, the problems it addresses, how it compares with SAP S/4HANA standard, and how its success would be measured.

## 1. Scope

**In scope:** the internal request for goods or services, from creation to an approval decision, and the hand-over of approved requisitions to purchasing (SAP S/4HANA).

**Out of scope:** sourcing, purchase orders, goods receipt and invoice verification. These stay in S/4HANA standard.

**Roles**

| Role | Responsibility |
|---|---|
| Requester | Describes the need, adds items, quotes and specifications, submits. |
| Approver | Decides within an approval limit: approve, return for changes, or reject. |
| Purchasing | Receives approved requisitions in S/4HANA and converts them into purchase orders. |
| AI reviewer (system) | Reads the requisition and attachments and gives a recommendation. Has no decision power. |

## 2. AS-IS process

A typical manual process, as found in many mid-size companies:

```mermaid
flowchart LR
    A[Requester sends<br/>request by e-mail<br/>or spreadsheet] --> B{Approver<br/>checks}
    B -- incomplete --> C[E-mail back:<br/>quote missing,<br/>unclear need]
    C --> A
    B -- ok --> D[Approver replies<br/>'approved']
    D --> E[Purchasing types<br/>the requisition<br/>into S/4HANA]
```

**Pain points**

| # | Pain point | Effect |
|---|---|---|
| P1 | Requests arrive incomplete (no quotes, vague justification, impossible dates). | Round trips between requester and approver; days lost per request. |
| P2 | Who approves is decided by hand. | Wrong approver, or a person approving above their authority. |
| P3 | A requester can approve their own request in small teams. | Segregation of duties is broken. |
| P4 | Decisions live in e-mail. | No audit trail; hard to answer an auditor. |
| P5 | Purchasing re-types approved requests in S/4HANA. | Typing errors, delay, duplicated effort. |
| P6 | The approver reads every quote alone. | Inconsistent checks; problems found late. |

## 3. TO-BE process

```mermaid
flowchart LR
    subgraph Requester
        A[Create requisition<br/>items, quotes, specs] --> B[Submit]
    end
    subgraph System
        B --> C{Rules<br/>R1-R5}
        C -- broken --> X[All errors shown<br/>at once]
        X --> A
        C -- ok --> D[Assign approver<br/>by limit, R5]
        D --> E[AI review:<br/>recommendation,<br/>confidence, risks]
    end
    subgraph Approver
        E --> F{Decide<br/>R6-R8}
        F -- return + comment --> A
        F -- reject + comment --> R[Rejected]
        F -- approve --> G[Approved]
    end
    subgraph "SAP S/4HANA"
        G --> H[Purchase requisition<br/>created by API]
    end
```

**How each pain point is addressed**

| Pain point | Solution in the app |
|---|---|
| P1 | Rules R1-R4 run on submit and list every problem at once. The AI review checks what rules cannot: whether quotes support the price and match the items. |
| P2 | R5 picks the approver with the smallest limit that covers the total. |
| P3 | R6 blocks a decision on one's own requisition; R7 allows only the assigned approver. |
| P4 | Every create, submit, AI review, decision and S/4HANA transfer is written to an audit log with user and time. |
| P5 | Approved requisitions are created in S/4HANA through the standard API. |
| P6 | The AI review gives every approver the same checklist, in the same place. |

## 4. Business rules

| Rule | Description | Type |
|---|---|---|
| R1 | At least one item; quantity and unit price above zero. | Data completeness |
| R2 | Justification of at least 50 characters. | Data completeness |
| R3 | Above 5,000 BRL, at least 3 supplier quotes. | Purchasing policy |
| R4 | Needed-by date at least 7 days ahead. | Lead time |
| R5 | Approver = smallest approval limit that covers the total. | Authorization |
| R6 | A requester cannot decide on their own requisition. | Segregation of duties |
| R7 | Only the assigned approver decides. | Authorization |
| R8 | Return and reject require a comment. | Traceability |

Thresholds (50 characters, 5,000 BRL, 3 quotes, 7 days) are policy values. In a real project they are confirmed with procurement and kept in configuration.

## 5. Fit-gap against SAP S/4HANA standard

| Requirement | S/4HANA standard | Fit / gap | Decision |
|---|---|---|---|
| Create a purchase requisition | ME51N, Fiori "Create Purchase Requisition" | Fit | Standard creates the requisition after approval. |
| Approval by amount | Release strategy (classic) or flexible workflow for purchase requisitions | Fit | Standard can route by amount. |
| Requesters without S/4HANA access | Needs S/4HANA users and roles for every requester | Gap | Side-by-side app on SAP BTP; S/4HANA users only for purchasing. |
| Block decision on own request (R6) | Possible through workflow configuration | Partial fit | Enforced in the app, close to the decision. |
| Completeness checks before approval (R1-R4) | Field checks; extra rules need BAdIs | Partial fit | Rules in the app, outside the core (clean core). |
| Quote and specification review | Not available | Gap | AI review as decision support. |
| Audit of decisions | Change documents, workflow log | Fit | App keeps its own log; S/4HANA keeps the requisition history. |

**Why an extension and not only configuration**

1. **Clean core.** Custom checks and AI stay outside S/4HANA. Upgrades of the core are not affected.
2. **Requesters outside S/4HANA.** Employees request purchases without an S/4HANA license or training.
3. **AI review.** Not part of standard; isolated behind one interface so the model can be changed.

**When standard is the better choice:** if every requester already works in S/4HANA and the rules are only amount-based, the flexible workflow covers the need with no custom development.

## 6. Integration

After approval the app creates the requisition in S/4HANA with the standard OData API `API_PURCHASEREQ_PROCESS_SRV` (purchase requisition header and items, deep insert). The S/4HANA number is stored on the requisition and in the audit log.

If the call fails, the requisition stays approved, the transfer is marked as failed, and the approver can retry. The approval itself never depends on S/4HANA being available.

In this repository the API is mocked locally, so the flow runs without an S/4HANA system.

## 7. KPIs

| KPI | Definition | Why it matters |
|---|---|---|
| Cycle time | Hours from first submit to final decision. | Main speed measure of the process. |
| First-time-right rate | Decided requisitions that were never returned / all decided. | Shows if rules and AI reduce round trips (P1). |
| Return rate | Requisitions returned at least once / all decided. | Inverse view of P1. |
| Approval rate | Approved / all decided. | Quality of incoming demand. |
| AI agreement | Decisions that match the AI recommendation / decisions with an AI review. | Tells if the AI is useful or ignored. |
| S/4HANA transfer success | Transferred / approved. | Health of the integration (P5). |

## 8. Risks and assumptions

| Risk | Mitigation |
|---|---|
| People trust the AI too much. | The AI never decides; the recommendation is shown as advice; agreement is measured. |
| AI gives a wrong or malformed answer. | Answer is validated against a JSON schema and retried once; on failure the process continues without it. |
| Sensitive data sent to an external model. | Use SAP Generative AI Hub inside the company's BTP account. |
| Approval limits change. | Limits are data (ApprovalLimits), not code. |
| S/4HANA unavailable. | Approval is stored first; transfer can be retried. |
