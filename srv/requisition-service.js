import cds from '@sap/cds'
import { checkSubmit, checkDecision, computeTotals } from './lib/rules.js'
import { createReviewer } from './ai/index.js'
import { runReview } from './ai/review.js'
import { transfer } from './s4/transfer.js'
import { computeKpis } from './lib/kpis.js'

const EDITABLE = ['DRAFT', 'RETURNED']
const DECISIONS = {
  approve: { status: 'APPROVED', audit: 'APPROVE' },
  reject: { status: 'REJECTED', audit: 'REJECT' },
  return: { status: 'RETURNED', audit: 'RETURN' }
}

export default class RequisitionService extends cds.ApplicationService {
  async init() {
    const { Requisitions, Items, Attachments, AiReviews, ApprovalLimits, AuditLog } = this.entities

    // Chosen by cds.requires['ai-reviewer']; tests replace it with a stub.
    this.reviewer = await createReviewer()

    this.on('me', (req) => ({
      id: req.user.id,
      roles: ['Requester', 'Approver'].filter((role) => req.user.is(role))
    }))

    this.on('kpis', async () => {
      const [requisitions, audit, reviews] = await Promise.all([
        SELECT.from(Requisitions).columns('ID', 'status', 's4Status'),
        SELECT.from(AuditLog).columns('requisition_ID', 'action', 'timestamp'),
        SELECT.from(AiReviews).columns('requisition_ID', 'recommendation', 'status', 'createdAt')
      ])
      return computeKpis({ requisitions, audit, reviews })
    })

    const audit = (requisition_ID, action, actor, note) =>
      INSERT.into(AuditLog).entries({ requisition_ID, action, actor, note })

    const recalc = async (ID) => {
      const items = await SELECT.from(Items).columns('ID', 'quantity', 'unitPrice').where({ requisition_ID: ID })
      const { lines, totalAmount } = computeTotals(items)
      for (const { ID: itemID, amount } of lines) await UPDATE(Items, itemID).with({ amount })
      await UPDATE(Requisitions, ID).with({ totalAmount })
    }

    // Only the requester can change a requisition, and only in DRAFT or RETURNED.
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

    // Requisitions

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

    // Fiori drafts. Saving a draft (draftActivate) runs the CREATE / UPDATE handlers above.
    this.before('EDIT', Requisitions, (req) => assertEditable(req, req.params[0]?.ID ?? req.data.ID))

    // Keeps the draft total current while the user edits items.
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

    this.before('NEW', Requisitions.drafts, (req) => { req.data.requester = req.user.id })
    this.after(['NEW', 'PATCH'], Items.drafts, async (_, req) => recalcDraft(await draftParentOf(req)))
    this.before('CANCEL', Items.drafts, async (req) => { req._parent = await draftParentOf(req) })
    this.after('CANCEL', Items.drafts, (_, req) => recalcDraft(req._parent))

    // AI reviews store risks as a JSON array; risksText lists them one per line for the UI.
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

    // Items and attachments follow the edit rules of their requisition.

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

    // submit: rules R1-R5, then the AI review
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

    // approve / reject / return: rules R6-R8

    for (const [action, { status, audit: auditAction }] of Object.entries(DECISIONS)) {
      this.on(action, Requisitions, async (req) => {
        const requisition = await SELECT.one.from(req.subject)
        if (!requisition) return req.reject({ status: 404, message: 'REQUISITION_NOT_FOUND' })
        if (requisition.status !== 'PENDING_APPROVAL')
          return req.reject({ status: 409, message: 'DECISION_INVALID_STATUS', args: [requisition.status] })

        // R6 is checked before the role so a requester gets the specific reason.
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
        if (status === 'APPROVED') await this.transferToS4(requisition.ID)
        return SELECT.one.from(Requisitions, requisition.ID)
      })
    }

    this.on('retryTransfer', Requisitions, async (req) => {
      const requisition = await SELECT.one.from(req.subject)
      if (!requisition) return req.reject({ status: 404, message: 'REQUISITION_NOT_FOUND' })
      if (requisition.status !== 'APPROVED' || requisition.s4Status !== 'FAILED')
        return req.reject({ status: 409, message: 'TRANSFER_NOT_RETRYABLE' })
      if (requisition.approver !== req.user.id)
        return req.reject({ status: 403, message: 'R7_NOT_ASSIGNED_APPROVER', args: [requisition.approver] })

      await this.transferToS4(requisition.ID)
      return SELECT.one.from(Requisitions, requisition.ID)
    })

    return super.init()
  }

  /**
   * Creates the approved requisition in S/4HANA. A failure does not undo the
   * approval: it is recorded and the approver can retry.
   */
  async transferToS4(ID) {
    const { Requisitions, Items, AuditLog } = this.entities
    const [requisition, items] = await Promise.all([
      SELECT.one.from(Requisitions, ID),
      SELECT.from(Items).where({ requisition_ID: ID }).orderBy('createdAt')
    ])
    const result = await transfer(requisition, items, this.s4)

    await UPDATE(Requisitions, ID).with({ s4Status: result.status, s4Number: result.number ?? null })
    await INSERT.into(AuditLog).entries({
      requisition_ID: ID,
      action: result.status === 'TRANSFERRED' ? 'S4_TRANSFER' : 'S4_TRANSFER_FAILED',
      actor: 'system',
      note: result.status === 'TRANSFERRED'
        ? `Purchase requisition ${result.number} created in S/4HANA`
        : `S/4HANA transfer failed: ${String(result.error).slice(0, 300)}`
    })
    if (result.status === 'FAILED') cds.log('s4').warn(`Transfer of ${ID} failed: ${result.error}`)
  }

  /**
   * Reviews an IN_REVIEW requisition and moves it to PENDING_APPROVAL.
   * The review is advisory: if it fails, it is stored as FAILED and the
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
