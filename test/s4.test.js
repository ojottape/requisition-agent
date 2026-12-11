import { buildPayload } from '../srv/s4/transfer.js'

const settings = { type: 'NB', plant: '1010', purchasingGroup: '001', materialGroup: 'L001', unit: 'EA' }

describe('S/4HANA payload', () => {
  const requisition = { number: 'REQ-2026-0001', title: 'Laptops for the new developers joining in January', currency: 'BRL', neededBy: '2027-01-15' }
  const items = [
    { description: 'Laptop 14in, 32 GB RAM, 1 TB SSD', quantity: 4, unitPrice: '1100.00' },
    { description: 'USB-C docking station with two display outputs and power delivery', quantity: 4, unitPrice: 350 }
  ]
  const payload = buildPayload(requisition, items, settings)

  test('header text fits the 40-character field', () => {
    expect(payload.PurReqnDescription).toBe('REQ-2026-0001 Laptops for the new develo')
    expect(payload.PurchaseRequisitionType).toBe('NB')
  })

  test('items are numbered 10, 20, ... and carry the organizational defaults', () => {
    expect(payload.to_PurchaseReqnItem.map((i) => i.PurchaseRequisitionItem)).toEqual(['10', '20'])
    expect(payload.to_PurchaseReqnItem[1]).toMatchObject({
      PurchaseRequisitionItemText: 'USB-C docking station with two display o',
      RequestedQuantity: 4,
      PurchaseRequisitionPrice: 350,
      PurReqnItemCurrency: 'BRL',
      Plant: '1010',
      PurchasingGroup: '001',
      MaterialGroup: 'L001',
      BaseUnit: 'EA',
      DeliveryDate: '2027-01-15'
    })
  })
})
