using {requisition as db} from '../db/schema';

@path    : '/odata/v4/requisition'
@requires: 'authenticated-user'
service RequisitionService {

  @odata.draft.enabled
  entity Requisitions   as projection on db.Requisitions
    actions {
      // Roles are checked in the handlers, so the user gets a clear message
      // (for example R6: no decision on your own requisition) instead of a bare 403.

      /** Validate rules R1-R5 and send the requisition to review. Requester role. */
      action submit()                  returns Requisitions;

      /** Approver decisions (R6-R8). Approver role. Comment is mandatory for reject and return. */
      action approve(comment : String) returns Requisitions;

      action reject(comment : String)  returns Requisitions;

      action ![return](comment : String) returns Requisitions;
    };

  entity Items          as projection on db.Items;
  entity Attachments    as projection on db.Attachments;

  @readonly
  entity AiReviews      as projection on db.AiReviews {
    *,
    /** risks as one bullet per line, for display. */
    virtual null as risksText : String
  };

  @readonly
  entity ApprovalLimits as projection on db.ApprovalLimits;

  @readonly
  entity AuditLog       as projection on db.AuditLog;

  /** The logged-in user and their roles, shown in the UI header. */
  function me() returns {
    id    : String;
    roles : many String;
  };
}

// Fields maintained by the server, never by the client.
annotate RequisitionService.Requisitions with {
  number      @readonly;
  requester   @readonly;
  totalAmount @readonly;
  currency    @readonly; // BRL for now; one currency per requisition
  status      @readonly;
  approver    @readonly;
};

annotate RequisitionService.Items with {
  amount @readonly;
};
