namespace requisition;

using {
  cuid,
  managed,
  sap.common.CodeList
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

type TransferStatus    : String(12) enum {
  TRANSFERRED;
  FAILED;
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
  s4Number      : String(10);     // purchase requisition created in S/4HANA
  s4Status      : TransferStatus;
  statusInfo    : Association to RequisitionStatuses
                    on statusInfo.code = status;
  items         : Composition of many Items
                    on items.requisition = $self;
  attachments   : Composition of many Attachments
                    on attachments.requisition = $self;
  aiReviews     : Composition of many AiReviews
                    on aiReviews.requisition = $self;
  auditLog      : Association to many AuditLog
                    on auditLog.requisition = $self;

  // Calculated on read for the UI (status colour, actions available to $user).
  // The handlers enforce the same rules.
  statusCriticality : Integer = case status
                                  when 'APPROVED' then 3
                                  when 'REJECTED' then 1
                                  when 'DRAFT'    then 0
                                  else 2
                                end;
  canSubmit         : Boolean = case when status in ('DRAFT', 'RETURNED') and requester = $user.id then true else false end;
  canDecide         : Boolean = case when status = 'PENDING_APPROVAL' and approver = $user.id and requester <> $user.id then true else false end;
  isLocked          : Boolean = case when status in ('DRAFT', 'RETURNED') and requester = $user.id then false else true end;
  canRetryTransfer  : Boolean = case when status = 'APPROVED' and s4Status = 'FAILED' and approver = $user.id then true else false end;
}

/** Translated status names. */
entity RequisitionStatuses : CodeList {
  key code : RequisitionStatus;
}

/** Requisition line item. amount = quantity * unitPrice. */
entity Items : cuid, managed {
  requisition : Association to Requisitions;
  description : String(255);
  quantity    : Integer;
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

/** AI review of a requisition. Advisory only; a person decides. */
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
