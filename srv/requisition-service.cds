using {requisition as db} from '../db/schema';

@path: '/odata/v4/requisition'
service RequisitionService {

  entity Requisitions   as projection on db.Requisitions;

  entity Items          as projection on db.Items;
  entity Attachments    as projection on db.Attachments;

  @readonly
  entity AiReviews      as projection on db.AiReviews;

  @readonly
  entity ApprovalLimits as projection on db.ApprovalLimits;

  @readonly
  entity AuditLog       as projection on db.AuditLog;
}

// Fields maintained by the server, never by the client.
annotate RequisitionService.Requisitions with {
  number      @readonly;
  totalAmount @readonly;
  status      @readonly;
  approver    @readonly;
};

annotate RequisitionService.Items with {
  amount @readonly;
};
