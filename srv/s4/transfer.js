import cds from '@sap/cds'

const SERVICE = 'API_PURCHASEREQ_PROCESS_SRV'

/** S/4HANA organizational defaults, from cds.requisition.s4 in package.json. */
const defaults = () => ({
  type: 'NB',
  plant: '1010',
  purchasingGroup: '001',
  materialGroup: 'L001',
  unit: 'EA',
  ...cds.env.requisition?.s4
})

const cut = (text, max) => String(text ?? '').slice(0, max)

/** Deep-insert payload for A_PurchaseRequisitionHeader. */
export function buildPayload(requisition, items, settings = defaults()) {
  return {
    PurchaseRequisitionType: settings.type,
    PurReqnDescription: cut(`${requisition.number} ${requisition.title}`, 40),
    to_PurchaseReqnItem: items.map((item, i) => ({
      PurchaseRequisitionItem: String((i + 1) * 10),
      PurchaseRequisitionItemText: cut(item.description, 40),
      MaterialGroup: settings.materialGroup,
      RequestedQuantity: Number(item.quantity),
      BaseUnit: settings.unit,
      PurchaseRequisitionPrice: Number(item.unitPrice),
      PurReqnItemCurrency: requisition.currency,
      Plant: settings.plant,
      PurchasingGroup: settings.purchasingGroup,
      DeliveryDate: requisition.neededBy
    }))
  }
}

/**
 * Creates the purchase requisition in S/4HANA.
 * Returns { status: 'TRANSFERRED', number } or { status: 'FAILED', error }; never throws.
 */
export async function transfer(requisition, items, s4) {
  try {
    s4 ??= await cds.connect.to(SERVICE)
    const { A_PurchaseRequisitionHeader } = s4.entities
    const created = await s4.run(INSERT.into(A_PurchaseRequisitionHeader).entries(buildPayload(requisition, items)))
    const number = created?.PurchaseRequisition ?? [...(created ?? [])][0]?.PurchaseRequisition
    if (!number) throw new Error('no purchase requisition number returned')
    return { status: 'TRANSFERRED', number }
  } catch (e) {
    return { status: 'FAILED', error: e.message }
  }
}
