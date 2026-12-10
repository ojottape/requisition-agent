using {requisition as db} from '../db/schema';

@path    : '/odata/v4/requisition'
@requires: 'authenticated-user'
service RequisitionService {

  @odata.draft.enabled
  entity Requisitions   as projection on db.Requisitions
    actions {
      /** Validate rules R1-R5 and send the requisition to review. */
      @(requires: 'Requester')
      action submit()                  returns Requisitions;

      /** Approver decisions (R6-R8). Comment is mandatory for reject and return. */
      @(requires: 'Approver')
      action approve(comment : String) returns Requisitions;

      @(requires: 'Approver')
      action reject(comment : String)  returns Requisitions;

      @(requires: 'Approver')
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
}

// Fields maintained by the server, never by the client.
annotate RequisitionService.Requisitions with {
  number      @readonly;
  requester   @readonly;
  totalAmount @readonly;
  status      @readonly;
  approver    @readonly;
};

annotate RequisitionService.Items with {
  amount @readonly;
};
