import cds from '@sap/cds'

/** Local mock of the S/4HANA purchase requisition API: assigns numbers like S/4HANA does. */
export default class PurchaseRequisitionMock extends cds.ApplicationService {
  init() {
    const { A_PurchaseRequisitionHeader } = this.entities
    let next = 20000000

    this.before('CREATE', A_PurchaseRequisitionHeader, (req) => {
      const number = String(++next).padStart(10, '0')
      req.data.PurchaseRequisition = number
      req.data.to_PurchaseReqnItem?.forEach((item, i) => {
        item.PurchaseRequisition = number
        item.PurchaseRequisitionItem ??= String((i + 1) * 10)
      })
    })

    return super.init()
  }
}
