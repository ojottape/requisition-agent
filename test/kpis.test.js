import { computeKpis } from '../srv/lib/kpis.js'

const at = (h) => new Date(Date.UTC(2026, 0, 1) + h * 3600e3).toISOString()
const log = (requisition_ID, action, h) => ({ requisition_ID, action, timestamp: at(h) })
const review = (requisition_ID, recommendation, h, status = 'SUCCESS') => ({ requisition_ID, recommendation, status, createdAt: at(h) })

describe('process KPIs', () => {
  const requisitions = [
    { ID: 'a', status: 'APPROVED', s4Status: 'TRANSFERRED' },
    { ID: 'b', status: 'APPROVED', s4Status: 'FAILED' },
    { ID: 'c', status: 'REJECTED' },
    { ID: 'd', status: 'DRAFT' }
  ]
  const audit = [
    log('a', 'SUBMIT', 0), log('a', 'APPROVE', 10),
    log('b', 'SUBMIT', 0), log('b', 'RETURN', 5), log('b', 'SUBMIT', 20), log('b', 'APPROVE', 30),
    log('c', 'SUBMIT', 0), log('c', 'REJECT', 20)
  ]
  const reviews = [
    review('a', 'APPROVE', 0), // approve -> agrees
    review('b', 'RETURN', 0), // return -> agrees
    review('b', 'APPROVE', 20), // approve -> agrees
    review('c', 'APPROVE', 0) // reject -> disagrees
  ]
  const k = computeKpis({ requisitions, audit, reviews })

  test('rates over decided requisitions', () => {
    expect(k).toMatchObject({ total: 4, decided: 3, approvalRate: 0.667, returnRate: 0.333, firstTimeRight: 0.667 })
  })

  test('cycle time runs from the first submit to the final decision', () => {
    expect(k.avgCycleHours).toBe(20) // (10 + 30 + 20) / 3
  })

  test('each decision is compared with the latest AI review before it', () => {
    expect(k).toMatchObject({ aiAgreement: 0.75, aiDecisions: 4 })
  })

  test('S/4HANA transfer rate over approved requisitions', () => {
    expect(k.s4TransferRate).toBe(0.5)
  })

  test('no data gives null rates, not zero', () => {
    expect(computeKpis({})).toMatchObject({ total: 0, approvalRate: null, avgCycleHours: null, aiAgreement: null })
  })
})
