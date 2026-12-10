import cds from '@sap/cds'
import { checkSubmit, checkDecision, computeTotals } from './lib/rules.js'

const EDITABLE = ['DRAFT', 'RETURNED']
const DECISIONS = {
  approve: { status: 'APPROVED', audit: 'APPROVE' },
  reject: { status: 'REJECTED', audit: 'REJECT' },
  return: { status: 'RETURNED', audit: 'RETURN' }
}

export default class RequisitionService extends cds.ApplicationService {
  async init() {
    const { Requisitions, Items, Attachments, ApprovalLimits, AuditLog } = this.entities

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
      if (!r) return req.reject(404, `Requisition ${ID} not found.`)
      if (!EDITABLE.includes(r.status)) return req.reject(409, `Requisition is ${r.status} and cannot be changed.`)
      if (r.requester !== req.user.id) return req.reject(403, 'Only the requester can change this requisition.')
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
        if (!parent) return req.reject(400, 'Item must belong to a requisition.')
        await assertEditable(req, parent)
        const result = await next()
        if (entity === Items) await recalc(parent)
        return result
      })
    }

    // ---------------------------------------------------------------
    // submit: R1-R5, then AI review
    // ---------------------------------------------------------------

    this.on('submit', Requisitions, async (req) => {
      const requisition = await SELECT.one.from(req.subject)
      if (!requisition) return req.reject(404, 'Requisition not found.')
      const { ID } = requisition

      if (!EDITABLE.includes(requisition.status))
        return req.reject(409, `Only DRAFT or RETURNED requisitions can be submitted (status is ${requisition.status}).`)
      if (requisition.requester !== req.user.id) return req.reject(403, 'Only the requester can submit.')

      const [items, attachments, limits] = await Promise.all([
        SELECT.from(Items).where({ requisition_ID: ID }),
        SELECT.from(Attachments).columns('type').where({ requisition_ID: ID }),
        SELECT.from(ApprovalLimits)
      ])

      const { errors, approver, totalAmount } = checkSubmit({ requisition, items, attachments, limits })
      if (errors.length) {
        for (const e of errors) req.error({ status: 400, code: e.code, message: e.message, target: e.target })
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
        if (!requisition) return req.reject(404, 'Requisition not found.')
        if (requisition.status !== 'PENDING_APPROVAL')
          return req.reject(409, `Only PENDING_APPROVAL requisitions can be decided (status is ${requisition.status}).`)

        const { comment } = req.data
        const errors = checkDecision({ requisition, user: req.user.id, action, comment })
        if (errors.length) {
          for (const e of errors) req.error({ status: e.status, code: e.code, message: e.message, target: e.target })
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
   * Move an IN_REVIEW requisition to PENDING_APPROVAL.
   * Phase 3 plugs the AI reviewer in here. The AI never blocks the process.
   */
  async review(ID) {
    const { Requisitions, AuditLog } = this.entities
    await UPDATE(Requisitions, ID).with({ status: 'PENDING_APPROVAL' })
    await INSERT.into(AuditLog).entries({
      requisition_ID: ID,
      action: 'AI_REVIEW',
      actor: 'system',
      note: 'AI review not configured; routed to approver.'
    })
  }
}
