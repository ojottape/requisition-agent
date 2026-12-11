import cds from '@sap/cds'
import { checkSubmit, checkDecision, computeTotals } from './lib/rules.js'
import { createReviewer } from './ai/index.js'
import { runReview } from './ai/review.js'

const EDITABLE = ['DRAFT', 'RETURNED']
const DECISIONS = {
  approve: { status: 'APPROVED', audit: 'APPROVE' },
  reject: { status: 'REJECTED', audit: 'REJECT' },
  return: { status: 'RETURNED', audit: 'RETURN' }
}

export default class RequisitionService extends cds.ApplicationService {
  async init() {
    const { Requisitions, Items, Attachments, ApprovalLimits, AuditLog } = this.entities

    /** AiReviewer chosen by configuration (cds.requires['ai-reviewer']). Tests may replace it. */
    this.reviewer = await createReviewer()

    // ---------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------

    const audit = (requisition_ID, action, actor, note) =>
      INSERT.into(AuditLog).entries({ requisition_ID, action, actor, note })

    /** Recompute item amounts and the header total from the database. */
    const recalc = async (ID) => {
      const items = await SELECT.from(Items).columns('ID', 'quantity', 'unitPrice').where({ requisition_ID: ID })
      const { lines, totalAmount } = computeTotals(items)
      for (const { ID: itemID, amount } of lines) await UPDATE(Items, itemID).with({ amount })
      await UPDATE(Requisitions, ID).with({ totalAmount })
    }

    /** Requisition data can change only in DRAFT or RETURNED, and only by its requester. */
    const assertEditable = async (req, ID) => {
      const r = await SELECT.one.from(Requisitions).columns('status', 'requester').where({ ID })
      if (!r) return req.reject({ status: 404, message: 'REQUISITION_NOT_FOUND' })
      if (!EDITABLE.includes(r.status)) return req.reject({ status: 409, message: 'REQUISITION_NOT_EDITABLE', args: [r.status] })
      if (r.requester !== req.user.id) return req.reject({ status: 403, message: 'ONLY_REQUESTER_CAN_CHANGE' })
    }

    const nextNumber = async () => {
      const prefix = `REQ-${new Date().getUTCFullYear()}-`
      const { n } = await SELECT.one.from(Requisitions).columns('count(1) as n').where`number like ${prefix + '%'}`
      return prefix + String(n + 1).padStart(4, '0')
    }

    // ---------------------------------------------------------------
    // Requisition CRUD
    // ---------------------------------------------------------------

    this.before('CREATE', Requisitions, async (req) => {
      const { lines, totalAmount } = computeTotals(req.data.items)
      Object.assign(req.data, {
        number: await nextNumber(),
        requester: req.user.id,
        status: 'DRAFT',
        approver: null,
        totalAmount
      })
      if (req.data.items) req.data.items = lines
    })

    this.after('CREATE', Requisitions, (_, req) => audit(req.data.ID, 'CREATE', req.user.id))

    this.before(['UPDATE', 'DELETE'], Requisitions, (req) => assertEditable(req, req.data.ID ?? req.params[0]?.ID ?? req.params[0]))

    this.after('UPDATE', Requisitions, (_, req) => recalc(req.data.ID))

    // ---------------------------------------------------------------
    // Fiori drafts: the UI edits a draft copy and saves it with
    // draftActivate, which runs the CREATE / UPDATE handlers above.
    // ---------------------------------------------------------------

    /** Opening a draft follows the same rule as a direct update. */
    this.before('EDIT', Requisitions, (req) => assertEditable(req, req.params[0]?.ID ?? req.data.ID))

    /** Keep item amounts and the draft total current while the user types. */
    const recalcDraft = async (ID) => {
      if (!ID) return
      const items = await SELECT.from(Items.drafts).columns('ID', 'quantity', 'unitPrice').where({ requisition_ID: ID })
      const { lines, totalAmount } = computeTotals(items)
      for (const { ID: itemID, amount } of lines) await UPDATE(Items.drafts).set({ amount }).where({ ID: itemID })
      await UPDATE(Requisitions.drafts).set({ totalAmount }).where({ ID })
    }
    const draftParentOf = async (req) => {
      const key = req.params.at(-1)
      const ID = req.event === 'NEW' ? req.data.ID : typeof key === 'object' ? key.ID : key
      const row = await SELECT.one.from(Items.drafts).columns('requisition_ID').where({ ID })
      return row?.requisition_ID
    }

    // ---------------------------------------------------------------
    // AI reviews: risks are stored as a JSON array; risksText shows them
    // one per line in the UI.
    // ---------------------------------------------------------------

    const { AiReviews } = this.entities
    const asked = (cols, name) => cols?.some((c) => c === '*' || c.ref?.[0] === name)

    this.before('READ', [AiReviews, AiReviews.drafts], (req) => {
      const cols = req.query.SELECT.columns
      if (cols && asked(cols, 'risksText') && !asked(cols, 'risks')) cols.push({ ref: ['risks'] })
    })

    this.after('READ', [AiReviews, AiReviews.drafts], (rows) => {
      for (const row of [].concat(rows ?? [])) {
        if (!row || !('risks' in row)) continue
        let list
        try { list = JSON.parse(row.risks ?? '[]') } catch { list = [row.risks] }
        if (!Array.isArray(list)) list = [String(list)]
        row.risksText = list.length ? list.map((r) => `• ${r}`).join('\n') : '—'
      }
    })

    /** Show the requester on a new draft before it is saved. */
    this.before('NEW', Requisitions.drafts, (req) => { req.data.requester = req.user.id })

    this.after(['NEW', 'PATCH'], Items.drafts, async (_, req) => recalcDraft(await draftParentOf(req)))
    this.before('CANCEL', Items.drafts, async (req) => { req._parent = await draftParentOf(req) })
    this.after('CANCEL', Items.drafts, (_, req) => recalcDraft(req._parent))

    // ---------------------------------------------------------------
    // Items and attachments: guarded by the parent's status
    // ---------------------------------------------------------------

    const parentOf = async (entity, req) => {
      if (req.event === 'CREATE') return req.data.requisition_ID
      const key = req.params.at(-1)
      const ID = typeof key === 'object' ? key.ID : key
      const row = await SELECT.one.from(entity, ID).columns('requisition_ID')
      return row?.requisition_ID
    }

    for (const entity of [Items, Attachments]) {
      this.on(['CREATE', 'UPDATE', 'DELETE'], entity, async (req, next) => {
        const parent = await parentOf(entity, req)
        if (!parent) return req.reject({ status: 400, message: 'PARENT_REQUISITION_REQUIRED' })
        await assertEditable(req, parent)
        const result = await next()
        if (entity === Items) await recalc(parent)
        return result
      })
    }

    // ---------------------------------------------------------------
    // submit: R1-R5, then AI review
    // ---------------------------------------------------------------

    this.on('me', (req) => ({
      id: req.user.id,
      roles: ['Requester', 'Approver'].filter((role) => req.user.is(role))
    }))

    this.on('submit', Requisitions, async (req) => {
      const requisition = await SELECT.one.from(req.subject)
      if (!requisition) return req.reject({ status: 404, message: 'REQUISITION_NOT_FOUND' })
      const { ID } = requisition

      if (!EDITABLE.includes(requisition.status))
        return req.reject({ status: 409, message: 'SUBMIT_INVALID_STATUS', args: [requisition.status] })
      if (!req.user.is('Requester')) return req.reject({ status: 403, message: 'NOT_A_REQUESTER' })
      if (requisition.requester !== req.user.id) return req.reject({ status: 403, message: 'ONLY_REQUESTER_CAN_SUBMIT' })

      const [items, attachments, limits] = await Promise.all([
        SELECT.from(Items).where({ requisition_ID: ID }),
        SELECT.from(Attachments).columns('type').where({ requisition_ID: ID }),
        SELECT.from(ApprovalLimits)
      ])

      const { errors, approver, totalAmount } = checkSubmit({ requisition, items, attachments, limits })
      if (errors.length) {
        for (const e of errors) req.error({ status: 400, ...e })
        return
      }

      await recalc(ID)
      await UPDATE(Requisitions, ID).with({ status: 'IN_REVIEW', approver, totalAmount })
      await audit(ID, 'SUBMIT', req.user.id, `Routed to ${approver}`)

      await this.review(ID)

      return SELECT.one.from(Requisitions, ID)
    })

    // ---------------------------------------------------------------
    // approve / reject / return: R6-R8
    // ---------------------------------------------------------------

    for (const [action, { status, audit: auditAction }] of Object.entries(DECISIONS)) {
      this.on(action, Requisitions, async (req) => {
        const requisition = await SELECT.one.from(req.subject)
        if (!requisition) return req.reject({ status: 404, message: 'REQUISITION_NOT_FOUND' })
        if (requisition.status !== 'PENDING_APPROVAL')
          return req.reject({ status: 409, message: 'DECISION_INVALID_STATUS', args: [requisition.status] })

        // Explicit reasons instead of a bare 403: own requisition first (R6), then the role.
        if (requisition.requester === req.user.id)
          return req.reject({ status: 403, code: 'R6', message: 'R6_SELF_DECISION' })
        if (!req.user.is('Approver')) return req.reject({ status: 403, message: 'NOT_AN_APPROVER' })

        const { comment } = req.data
        const errors = checkDecision({ requisition, user: req.user.id, action, comment })
        if (errors.length) {
          for (const e of errors) req.error(e)
          return
        }

        await UPDATE(Requisitions, requisition.ID).with({ status })
        await audit(requisition.ID, auditAction, req.user.id, comment)
        return SELECT.one.from(Requisitions, requisition.ID)
      })
    }

    return super.init()
  }

  /**
   * AI review of an IN_REVIEW requisition, then move it to PENDING_APPROVAL.
   *
   * The AI is advisory and never blocks the process: if the reviewer fails
   * or answers invalid JSON twice, the review is stored as FAILED and the
   * requisition still goes to the approver.
   */
  async review(ID) {
    const { Requisitions, Items, Attachments, AiReviews, AuditLog } = this.entities

    let result
    try {
      const [requisition, items, attachments] = await Promise.all([
        SELECT.one.from(Requisitions, ID),
        SELECT.from(Items).where({ requisition_ID: ID }),
        SELECT.from(Attachments).columns('type', 'fileName', 'textContent').where({ requisition_ID: ID })
      ])
      result = await runReview(this.reviewer, { requisition, items, attachments })
    } catch (e) {
      result = { status: 'FAILED', error: e.message, model: this.reviewer?.model, promptVersion: null }
    }

    const { review } = result
    await INSERT.into(AiReviews).entries({
      requisition_ID: ID,
      status: result.status,
      model: result.model,
      promptVersion: result.promptVersion,
      summary: review?.summary,
      risks: review ? JSON.stringify(review.risks) : null,
      recommendation: review?.recommendation,
      rationale: review?.rationale,
      confidence: review?.confidence
    })

    if (result.status === 'FAILED') cds.log('ai').warn(`AI review failed for ${ID}: ${result.error}`)

    await UPDATE(Requisitions, ID).with({ status: 'PENDING_APPROVAL' })
    await INSERT.into(AuditLog).entries({
      requisition_ID: ID,
      action: 'AI_REVIEW',
      actor: 'system',
      note:
        result.status === 'SUCCESS'
          ? `Recommendation ${review.recommendation} (${review.confidence}) by ${result.model}`
          : `AI review failed (${String(result.error).slice(0, 300)}); routed to approver without recommendation.`
    })
  }
}
