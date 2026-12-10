namespace requisition;

using {
  cuid,
  managed
} from '@sap/cds/common';

type Amount            : Decimal(15, 2);

type RequisitionStatus : String(20) enum {
  DRAFT;
  IN_REVIEW;
  PENDING_APPROVAL;
  APPROVED;
  REJECTED;
  RETURNED;
}

type AttachmentType    : String(10) enum {
  QUOTE;
  SPEC;
}

type Recommendation    : String(10) enum {
  APPROVE;
  RETURN;
}

type AiReviewStatus    : String(10) enum {
  SUCCESS;
  FAILED;
}

/** Purchase requisition header. totalAmount is the sum of item amounts. */
entity Requisitions : cuid, managed {
  number        : String(20);
  title         : String(100);
  justification : String(2000);
  requester     : String(100);
  department    : String(100);
  neededBy      : Date;
  totalAmount   : Amount default 0;
  currency      : String(3) default 'BRL';
  status        : RequisitionStatus default 'DRAFT';
  approver      : String(100);
  items         : Composition of many Items
                    on items.requisition = $self;
  attachments   : Composition of many Attachments
                    on attachments.requisition = $self;
  aiReviews     : Composition of many AiReviews
                    on aiReviews.requisition = $self;
  auditLog      : Association to many AuditLog
                    on auditLog.requisition = $self;
}

/** Requisition line item. amount = quantity * unitPrice. */
entity Items : cuid, managed {
  requisition : Association to Requisitions;
  description : String(255);
  quantity    : Decimal(13, 3);
  unitPrice   : Amount;
  amount      : Amount;
}

/** Supporting document pasted as text (supplier quote or technical spec). */
entity Attachments : cuid, managed {
  requisition : Association to Requisitions;
  type        : AttachmentType;
  fileName    : String(255);
  textContent : LargeString;
}

/** LLM review of a requisition. Advisory only: a human always decides. */
entity AiReviews : cuid, managed {
  requisition    : Association to Requisitions;
  summary        : String(2000);
  risks          : LargeString; // JSON array of strings
  recommendation : Recommendation;
  rationale      : String(2000);
  confidence     : Decimal(3, 2);
  model          : String(100);
  promptVersion  : String(20);
  status         : AiReviewStatus;
}

/** Approval authority: an approver may decide requisitions up to maxAmount. */
entity ApprovalLimits : cuid {
  approver  : String(100);
  maxAmount : Amount;
}

/** Append-only trail of every status change and decision. */
entity AuditLog : cuid {
  requisition : Association to Requisitions;
  action      : String(30);
  actor       : String(100);
  timestamp   : Timestamp @cds.on.insert: $now;
  note        : String(2000);
}
