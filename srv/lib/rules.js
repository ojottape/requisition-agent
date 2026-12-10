/**
 * Business rules for purchase requisitions.
 *
 * Pure functions: no database access, no CAP request object.
 * Each check returns a list of errors so the service can report
 * all violations at once instead of stopping at the first one.
 */

export const MIN_JUSTIFICATION_LENGTH = 50
export const QUOTE_THRESHOLD = 5000
export const MIN_QUOTES = 3
export const MIN_LEAD_TIME_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

export const round2 = (n) => Math.round(Number(n) * 100) / 100

/** Today's date as YYYY-MM-DD (UTC). */
export const today = () => new Date().toISOString().slice(0, 10)

/** Whole days between two YYYY-MM-DD dates (b - a). */
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS)

/** Line amount and total, rounded to 2 decimals. */
export function computeTotals(items = []) {
  const lines = items.map((i) => ({ ...i, amount: round2(Number(i.quantity ?? 0) * Number(i.unitPrice ?? 0)) }))
  const totalAmount = round2(lines.reduce((sum, i) => sum + i.amount, 0))
  return { lines, totalAmount }
}

/**
 * R5: the approver is the one with the smallest limit that still covers the total.
 * Returns null when no limit is high enough.
 */
export function pickApprover(limits = [], total) {
  const candidates = limits
    .filter((l) => Number(l.maxAmount) >= Number(total))
    .sort((a, b) => Number(a.maxAmount) - Number(b.maxAmount))
  return candidates[0]?.approver ?? null
}

/**
 * Rules checked on submit (R1-R5).
 * @returns {{ errors: Array<{code, message, target?}>, approver: string|null, totalAmount: number }}
 */
export function checkSubmit({ requisition, items = [], attachments = [], limits = [], on = today() }) {
  const errors = []
  const { totalAmount } = computeTotals(items)

  // R1: at least one item, every item with quantity and unit price above zero
  if (items.length === 0) {
    errors.push({ code: 'R1', target: 'items', message: 'Add at least one item.' })
  } else {
    items.forEach((item, idx) => {
      if (!(Number(item.quantity) > 0) || !(Number(item.unitPrice) > 0)) {
        errors.push({
          code: 'R1',
          target: `items(${item.ID ?? idx})`,
          message: `Item ${idx + 1} needs quantity and unit price greater than 0.`
        })
      }
    })
  }

  // R2: justification with at least 50 characters
  const justification = (requisition.justification ?? '').trim()
  if (justification.length < MIN_JUSTIFICATION_LENGTH) {
    errors.push({
      code: 'R2',
      target: 'justification',
      message: `Justification needs at least ${MIN_JUSTIFICATION_LENGTH} characters (has ${justification.length}).`
    })
  }

  // R3: above BRL 5,000 requires 3 or more quotes
  const quotes = attachments.filter((a) => a.type === 'QUOTE').length
  if (totalAmount > QUOTE_THRESHOLD && quotes < MIN_QUOTES) {
    errors.push({
      code: 'R3',
      target: 'attachments',
      message: `Total above ${QUOTE_THRESHOLD} requires at least ${MIN_QUOTES} quotes (has ${quotes}).`
    })
  }

  // R4: needed-by date at least 7 days ahead
  if (!requisition.neededBy) {
    errors.push({ code: 'R4', target: 'neededBy', message: 'Needed-by date is required.' })
  } else if (daysBetween(on, requisition.neededBy) < MIN_LEAD_TIME_DAYS) {
    errors.push({
      code: 'R4',
      target: 'neededBy',
      message: `Needed-by date must be at least ${MIN_LEAD_TIME_DAYS} days from today.`
    })
  }

  // R5: an approval limit must cover the total
  const approver = pickApprover(limits, totalAmount)
  if (!approver) {
    errors.push({ code: 'R5', target: 'totalAmount', message: `No approver has a limit that covers ${totalAmount}.` })
  }

  return { errors, approver, totalAmount }
}

/**
 * Rules checked on approve, reject and return (R6-R8).
 * @param {'approve'|'reject'|'return'} action
 */
export function checkDecision({ requisition, user, action, comment }) {
  const errors = []

  // R6: requester cannot decide on their own requisition
  if (user === requisition.requester) {
    errors.push({ code: 'R6', status: 403, message: 'You cannot decide on your own requisition.' })
  }

  // R7: only the assigned approver decides
  if (user !== requisition.approver) {
    errors.push({ code: 'R7', status: 403, message: `Only the assigned approver (${requisition.approver}) can decide.` })
  }

  // R8: reject and return need a comment
  if ((action === 'reject' || action === 'return') && !(comment ?? '').trim()) {
    errors.push({ code: 'R8', status: 400, target: 'comment', message: `A comment is required to ${action}.` })
  }

  return errors
}
