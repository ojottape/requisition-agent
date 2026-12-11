/*
 * Subset of the SAP S/4HANA API "Purchase Requisition" (API_PURCHASEREQ_PROCESS_SRV, OData V2):
 * only the header and item fields this app sends.
 * To connect a real system, replace this file with the full EDMX:
 *   cds import API_PURCHASEREQ_PROCESS_SRV.edmx --as cds
 */
@cds.external: true
service API_PURCHASEREQ_PROCESS_SRV {

  entity A_PurchaseRequisitionHeader {
    key PurchaseRequisition     : String(10);
        PurchaseRequisitionType : String(4);
        PurReqnDescription      : String(40);
        to_PurchaseReqnItem     : Composition of many A_PurchaseRequisitionItem
                                    on to_PurchaseReqnItem.PurchaseRequisition = PurchaseRequisition;
  }

  entity A_PurchaseRequisitionItem {
    key PurchaseRequisition         : String(10);
    key PurchaseRequisitionItem     : String(5);
        PurchaseRequisitionItemText : String(40);
        MaterialGroup               : String(9);
        RequestedQuantity           : Decimal(13, 3);
        BaseUnit                    : String(3);
        PurchaseRequisitionPrice    : Decimal(14, 3);
        PurReqnItemCurrency         : String(5);
        Plant                       : String(4);
        PurchasingGroup             : String(3);
        DeliveryDate                : Date;
  }
}
