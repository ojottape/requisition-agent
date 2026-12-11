using {requisition as db} from '../db/schema';

@path    : '/odata/v4/requisition'
@requires: 'authenticated-user'
service RequisitionService {

  @odata.draft.enabled
  entity Requisitions   as projection on db.Requisitions
    actions {
      // Roles are checked in the handlers to return a specific message instead of a plain 403.
      action submit()                  returns Requisitions; // Requester, rules R1-R5
      action approve(comment : String) returns Requisitions; // Approver, rules R6-R8
      action reject(comment : String)  returns Requisitions;
      action ![return](comment : String) returns Requisitions;
      action retryTransfer()           returns Requisitions; // Approver, after a failed S/4HANA transfer
    };

  entity Items          as projection on db.Items;
  entity Attachments    as projection on db.Attachments;

  @readonly
  entity AiReviews      as projection on db.AiReviews {
    *,
    virtual null as risksText : String
  };

  @readonly
  entity ApprovalLimits as projection on db.ApprovalLimits;

  @readonly
  entity AuditLog       as projection on db.AuditLog;

  // Process KPIs for the insights page (definitions in docs/process.md).
  function kpis() returns {
    total          : Integer;
    decided        : Integer;
    approvalRate   : Decimal(4, 3);
    returnRate     : Decimal(4, 3);
    firstTimeRight : Decimal(4, 3);
    avgCycleHours  : Decimal(9, 1);
    aiAgreement    : Decimal(4, 3);
    aiDecisions    : Integer;
    s4TransferRate : Decimal(4, 3);
    byStatus       : many {
      status : String;
      count  : Integer;
    };
  };

  // Logged-in user and roles, for the UI header.
  function me() returns {
    id    : String;
    roles : many String;
  };
}

// Set by the server only.
annotate RequisitionService.Requisitions with {
  number      @readonly;
  requester   @readonly;
  totalAmount @readonly;
  currency    @readonly; // one currency per requisition (BRL)
  status      @readonly;
  approver    @readonly;
  s4Number    @readonly;
  s4Status    @readonly;
};

annotate RequisitionService.Items with {
  amount @readonly;
};
