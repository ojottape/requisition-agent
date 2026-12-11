/**
 * Process KPIs, computed from requisitions, the audit log and AI reviews.
 * Definitions are in docs/process.md (section 7). Rates are 0..1, or null
 * when there is nothing to measure yet.
 */

const DECIDED = ['APPROVED', 'REJECTED']
const DECISIONS = ['APPROVE', 'RETURN', 'REJECT']
const HOUR = 3600 * 1000

const rate = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 1000 : null)
const time = (value) => Date.parse(value)

export function computeKpis({ requisitions = [], audit = [], reviews = [] }) {
  const byRequisition = (rows) => {
    const map = new Map()
    for (const row of rows) map.set(row.requisition_ID, [...(map.get(row.requisition_ID) ?? []), row])
    return map
  }
  const events = byRequisition([...audit].sort((a, b) => time(a.timestamp) - time(b.timestamp)))
  const aiReviews = byRequisition(reviews.filter((r) => r.status === 'SUCCESS'))

  const decided = requisitions.filter((r) => DECIDED.includes(r.status))
  const approved = requisitions.filter((r) => r.status === 'APPROVED')
  const returned = decided.filter((r) => (events.get(r.ID) ?? []).some((e) => e.action === 'RETURN'))

  const cycleHours = decided
    .map((r) => {
      const log = events.get(r.ID) ?? []
      const submit = log.find((e) => e.action === 'SUBMIT')
      const decision = log.findLast((e) => e.action === 'APPROVE' || e.action === 'REJECT')
      return submit && decision ? (time(decision.timestamp) - time(submit.timestamp)) / HOUR : null
    })
    .filter((h) => h !== null)

  // Each decision is compared with the latest successful AI review before it.
  let withReview = 0
  let agreed = 0
  for (const [ID, log] of events) {
    for (const decision of log.filter((e) => DECISIONS.includes(e.action))) {
      const review = (aiReviews.get(ID) ?? [])
        .filter((r) => time(r.createdAt) <= time(decision.timestamp))
        .sort((a, b) => time(a.createdAt) - time(b.createdAt))
        .at(-1)
      if (!review) continue
      withReview++
      const followsAi = review.recommendation === 'APPROVE' ? decision.action === 'APPROVE' : decision.action !== 'APPROVE'
      if (followsAi) agreed++
    }
  }

  const counts = new Map()
  for (const r of requisitions) counts.set(r.status, (counts.get(r.status) ?? 0) + 1)

  return {
    total: requisitions.length,
    decided: decided.length,
    approvalRate: rate(approved.length, decided.length),
    returnRate: rate(returned.length, decided.length),
    firstTimeRight: rate(decided.length - returned.length, decided.length),
    avgCycleHours: cycleHours.length ? Math.round((cycleHours.reduce((a, b) => a + b, 0) / cycleHours.length) * 10) / 10 : null,
    aiAgreement: rate(agreed, withReview),
    aiDecisions: withReview,
    s4TransferRate: rate(approved.filter((r) => r.s4Status === 'TRANSFERRED').length, approved.length),
    byStatus: [...counts].map(([status, count]) => ({ status, count }))
  }
}
