import cds from '@sap/cds'
import path from 'node:path'

const { GET, POST, PATCH } = cds.test(path.resolve(import.meta.dirname, '..'), '--with-mocks')

const BASE = '/odata/v4/requisition'
const NS = 'RequisitionService'
const LONG_JUSTIFICATION = 'Needed to replace equipment that failed during the last quarter audit.'

// helpers

const as = (username) => ({ auth: { username, password: '' } })

const inDays = (n) => {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const quotes = (n) =>
  Array.from({ length: n }, (_, i) => ({
    type: 'QUOTE',
    fileName: `quote-${i + 1}.txt`,
    textContent: `Supplier ${i + 1} quote`
  }))

/** A requisition that passes every submit rule (total 3000, approver bob). */
const validPayload = (overrides = {}) => ({
  title: 'Test requisition',
  justification: LONG_JUSTIFICATION,
  department: 'IT',
  neededBy: inDays(14),
  items: [{ description: 'Monitor', quantity: 3, unitPrice: 1000 }],
  attachments: [],
  ...overrides
})

const create = async (user, overrides) => {
  const { data } = await POST(`${BASE}/Requisitions`, { ...validPayload(overrides), IsActiveEntity: true }, as(user))
  return data
}

const act = (user, ID, action, body = {}) =>
  POST(`${BASE}/Requisitions(ID=${ID},IsActiveEntity=true)/${NS}.${action}`, body, as(user))

/** Runs a request that must fail; returns { status, codes, messages }. */
const fails = async (promise) => {
  try {
    await promise
  } catch (e) {
    const { status, data } = e.response
    const err = data.error
    const list = err.details ?? [err]
    return { status, codes: list.map((d) => d.code), messages: list.map((d) => d.message) }
  }
  throw new Error('Expected request to fail, but it succeeded')
}

const submitted = async (user, overrides) => {
  const r = await create(user, overrides)
  const { data } = await act(user, r.ID, 'submit')
  return data
}

// create

describe('create', () => {
  test('server sets number, requester, status and totals', async () => {
    const r = await create('alice')
    expect(r.number).toMatch(/^REQ-\d{4}-\d{4}$/)
    expect(r.requester).toBe('alice')
    expect(r.status).toBe('DRAFT')
    expect(Number(r.totalAmount)).toBe(3000)
  })

  test('client cannot set read-only fields', async () => {
    const r = await create('alice', { status: 'APPROVED', approver: 'alice', requester: 'mallory' })
    expect(r.status).toBe('DRAFT')
    expect(r.approver).toBeNull()
    expect(r.requester).toBe('alice')
  })
})

// submit rules R1-R5

describe('submit', () => {
  test('valid requisition goes to PENDING_APPROVAL', async () => {
    const r = await submitted('alice')
    expect(r.status).toBe('PENDING_APPROVAL')
  })

  test('R1 passes with items of positive quantity and price', async () => {
    const r = await submitted('alice', { items: [{ description: 'Mouse', quantity: 1, unitPrice: 50 }] })
    expect(r.status).toBe('PENDING_APPROVAL')
  })

  test('R1 fails without items', async () => {
    const r = await create('alice', { items: [] })
    const { status, codes } = await fails(act('alice', r.ID, 'submit'))
    expect(status).toBe(400)
    expect(codes).toEqual(['R1'])
  })

  test('R1 fails with zero quantity', async () => {
    const r = await create('alice', { items: [{ description: 'Mouse', quantity: 0, unitPrice: 50 }] })
    expect((await fails(act('alice', r.ID, 'submit'))).codes).toEqual(['R1'])
  })

  test('R2 passes with exactly 50 characters', async () => {
    const r = await submitted('alice', { justification: 'x'.repeat(50) })
    expect(r.status).toBe('PENDING_APPROVAL')
  })

  test('R2 fails with short justification', async () => {
    const r = await create('alice', { justification: 'Need it.' })
    expect((await fails(act('alice', r.ID, 'submit'))).codes).toEqual(['R2'])
  })

  test('R3 passes above 5000 with 3 quotes', async () => {
    const r = await submitted('alice', {
      items: [{ description: 'Laptop', quantity: 1, unitPrice: 6000 }],
      attachments: quotes(3)
    })
    expect(r.status).toBe('PENDING_APPROVAL')
  })

  test('R3 fails above 5000 with 2 quotes', async () => {
    const r = await create('alice', {
      items: [{ description: 'Laptop', quantity: 1, unitPrice: 6000 }],
      attachments: quotes(2)
    })
    expect((await fails(act('alice', r.ID, 'submit'))).codes).toEqual(['R3'])
  })

  test('R4 passes with neededBy exactly 7 days ahead', async () => {
    const r = await submitted('alice', { neededBy: inDays(7) })
    expect(r.status).toBe('PENDING_APPROVAL')
  })

  test('R4 fails with neededBy 3 days ahead', async () => {
    const r = await create('alice', { neededBy: inDays(3) })
    expect((await fails(act('alice', r.ID, 'submit'))).codes).toEqual(['R4'])
  })

  test('R5 picks the smallest limit that covers the total', async () => {
    const small = await submitted('alice')
    expect(small.approver).toBe('bob')
    const large = await submitted('alice', {
      items: [{ description: 'Server', quantity: 1, unitPrice: 20000 }],
      attachments: quotes(3)
    })
    expect(large.approver).toBe('carol')
  })

  test('R5 fails when no limit covers the total', async () => {
    const r = await create('alice', {
      items: [{ description: 'Truck', quantity: 1, unitPrice: 60000 }],
      attachments: quotes(3)
    })
    expect((await fails(act('alice', r.ID, 'submit'))).codes).toEqual(['R5'])
  })

  test('returns all rule errors at once and keeps status DRAFT', async () => {
    const r = await create('alice', { items: [], justification: 'short', neededBy: inDays(1) })
    const { status, codes } = await fails(act('alice', r.ID, 'submit'))
    expect(status).toBe(400)
    expect(codes.sort()).toEqual(['R1', 'R2', 'R4'])
    const { data } = await GET(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)`, as('alice'))
    expect(data.status).toBe('DRAFT')
  })

  test('only users with the Requester role can submit', async () => {
    const r = await create('alice')
    const { status, codes, messages } = await fails(act('bob', r.ID, 'submit'))
    expect(status).toBe(403)
    expect(codes).toEqual(['NOT_A_REQUESTER'])
    expect(messages[0]).toMatch(/Requester role/)
  })
})

// decision rules R6-R8

describe('decisions', () => {
  const large = {
    items: [{ description: 'Server', quantity: 1, unitPrice: 20000 }],
    attachments: quotes(3)
  }

  test('R6 fails when the requester approves their own requisition', async () => {
    const r = await submitted('carol', large) // carol is requester and assigned approver
    expect(r.approver).toBe('carol')
    const { status, codes } = await fails(act('carol', r.ID, 'approve'))
    expect(status).toBe(403)
    expect(codes).toEqual(['R6'])
  })

  test('R6 comes first: a requester without the Approver role sees the R6 reason, not a bare 403', async () => {
    const r = await submitted('alice')
    for (const action of ['approve', 'reject', 'return']) {
      const { status, codes, messages } = await fails(act('alice', r.ID, action, { comment: 'x' }))
      expect(status).toBe(403)
      expect(codes).toEqual(['R6'])
      expect(messages[0]).toMatch(/You created this requisition/)
    }
  })

  test('a user without the Approver role gets an explicit message', async () => {
    const r = await submitted('alice')
    const { status, codes, messages } = await fails(act('dave', r.ID, 'approve'))
    expect(status).toBe(403)
    expect(codes).toEqual(['NOT_AN_APPROVER'])
    expect(messages[0]).toMatch(/Approver role/)
  })

  test('me() returns the logged-in user and roles', async () => {
    expect((await GET(`${BASE}/me()`, as('carol'))).data).toMatchObject({ id: 'carol', roles: ['Requester', 'Approver'] })
    expect((await GET(`${BASE}/me()`, as('bob'))).data).toMatchObject({ id: 'bob', roles: ['Approver'] })
  })

  test('UI flags depend on the logged-in user', async () => {
    const flags = async (user, ID) =>
      (await GET(`${BASE}/Requisitions(ID=${ID},IsActiveEntity=true)?$select=canSubmit,canDecide,isLocked`, as(user))).data

    const draft = await create('alice')
    expect(await flags('alice', draft.ID)).toMatchObject({ canSubmit: true, canDecide: false, isLocked: false })
    expect(await flags('dave', draft.ID)).toMatchObject({ canSubmit: false, isLocked: true })

    const pending = await submitted('alice') // assigned to bob
    expect(await flags('bob', pending.ID)).toMatchObject({ canDecide: true, isLocked: true })
    expect(await flags('alice', pending.ID)).toMatchObject({ canDecide: false, canSubmit: false })
    expect(await flags('carol', pending.ID)).toMatchObject({ canDecide: false })

    const own = await submitted('carol', large) // carol requested and is the assigned approver (R6)
    expect(await flags('carol', own.ID)).toMatchObject({ canDecide: false })
  })

  test('R6 and R7 pass: assigned approver approves', async () => {
    const r = await submitted('alice', large)
    const { data } = await act('carol', r.ID, 'approve')
    expect(data.status).toBe('APPROVED')
  })

  test('R7 fails when another approver decides', async () => {
    const r = await submitted('alice', large) // assigned to carol
    const { status, codes } = await fails(act('bob', r.ID, 'approve'))
    expect(status).toBe(403)
    expect(codes).toEqual(['R7'])
  })

  test('R8 fails: reject without comment', async () => {
    const r = await submitted('alice')
    const { status, codes } = await fails(act('bob', r.ID, 'reject', { comment: '  ' }))
    expect(status).toBe(400)
    expect(codes).toEqual(['R8'])
  })

  test('R8 fails: return without comment', async () => {
    const r = await submitted('alice')
    expect((await fails(act('bob', r.ID, 'return'))).codes).toEqual(['R8'])
  })

  test('R8 passes: reject with comment', async () => {
    const r = await submitted('alice')
    const { data } = await act('bob', r.ID, 'reject', { comment: 'Budget frozen until Q2.' })
    expect(data.status).toBe('REJECTED')
  })

  test('returned requisition can be edited and submitted again', async () => {
    const r = await submitted('alice')
    await act('bob', r.ID, 'return', { comment: 'Add the department cost center.' })
    await PATCH(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)`, { department: 'IT - CC 4410' }, as('alice'))
    const { data } = await act('alice', r.ID, 'submit')
    expect(data.status).toBe('PENDING_APPROVAL')
  })

  test('decisions only on PENDING_APPROVAL', async () => {
    const r = await create('alice')
    expect((await fails(act('bob', r.ID, 'approve'))).status).toBe(409)
  })
})

// Fiori draft flow (what the UI does)

describe('Fiori draft flow', () => {
  const draft = (ID) => `${BASE}/Requisitions(ID=${ID},IsActiveEntity=false)`

  test('create draft, add items, totals follow, activate, submit', async () => {
    const { data: d } = await POST(`${BASE}/Requisitions`, {}, as('alice'))
    expect(d).toMatchObject({ IsActiveEntity: false, status: 'DRAFT' })

    await PATCH(draft(d.ID), { title: 'Draft flow', justification: LONG_JUSTIFICATION, department: 'IT', neededBy: inDays(14) }, as('alice'))
    const { data: item } = await POST(`${draft(d.ID)}/items`, { description: 'Dock', quantity: 2, unitPrice: 150 }, as('alice'))
    await PATCH(`${draft(d.ID)}/items(ID=${item.ID},IsActiveEntity=false)`, { quantity: 4 }, as('alice'))

    const { data: during } = await GET(draft(d.ID), as('alice'))
    expect(Number(during.totalAmount)).toBe(600)

    const { data: active } = await POST(`${draft(d.ID)}/${NS}.draftActivate`, {}, as('alice'))
    expect(active).toMatchObject({ IsActiveEntity: true, requester: 'alice', status: 'DRAFT' })
    expect(active.number).toMatch(/^REQ-\d{4}-\d{4}$/)
    expect(Number(active.totalAmount)).toBe(600)

    const { data: sent } = await act('alice', d.ID, 'submit')
    expect(sent.status).toBe('PENDING_APPROVAL')
  })

  test('a pending requisition cannot be opened for editing', async () => {
    const r = await submitted('alice')
    const res = await fails(POST(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)/${NS}.draftEdit`, { PreserveChanges: true }, as('alice')))
    expect(res.status).toBe(409)
  })

  test('only the requester can open a draft of a returned requisition', async () => {
    const r = await submitted('alice')
    await act('bob', r.ID, 'return', { comment: 'Add a quote' })
    const res = await fails(POST(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)/${NS}.draftEdit`, { PreserveChanges: true }, as('dave')))
    expect(res.status).toBe(403)
  })

  test('requester edits a returned requisition in a draft and resubmits', async () => {
    const r = await submitted('alice')
    await act('bob', r.ID, 'return', { comment: 'Clarify the department' })
    await POST(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)/${NS}.draftEdit`, { PreserveChanges: true }, as('alice'))
    await PATCH(draft(r.ID), { department: 'IT - CC 4410' }, as('alice'))
    const { data: saved } = await POST(`${draft(r.ID)}/${NS}.draftActivate`, {}, as('alice'))
    expect(saved).toMatchObject({ department: 'IT - CC 4410', status: 'RETURNED' })

    const { data: again } = await act('alice', r.ID, 'submit')
    expect(again.status).toBe('PENDING_APPROVAL')
    const { data: reviews } = await GET(`${BASE}/AiReviews?$filter=requisition_ID eq ${r.ID}`, as('alice'))
    expect(reviews.value).toHaveLength(2)
  })
})

// AI review on submit

describe('AI review', () => {
  const reviewsOf = async (ID) =>
    (await GET(`${BASE}/AiReviews?$filter=requisition_ID eq ${ID}`, as('alice'))).data.value

  test('submit stores a successful review from the configured reviewer (mock)', async () => {
    const r = await submitted('alice')
    const [review] = await reviewsOf(r.ID)
    expect(review).toMatchObject({ status: 'SUCCESS', model: 'mock-reviewer', promptVersion: 'v1' })
    expect(['APPROVE', 'RETURN']).toContain(review.recommendation)
    const risks = JSON.parse(review.risks)
    expect(Array.isArray(risks)).toBe(true)
    expect(review.risksText).toBe(risks.length ? risks.map((r) => `• ${r}`).join('\n') : '—')

    const { data: only } = await GET(`${BASE}/AiReviews(ID=${review.ID},IsActiveEntity=true)?$select=risksText`, as('alice'))
    expect(only.risksText).toBe(review.risksText)
  })

  describe('when the reviewer fails', () => {
    let srv, original
    beforeAll(() => {
      srv = cds.services.RequisitionService
      original = srv.reviewer
    })
    afterAll(() => {
      srv.reviewer = original
    })

    test('provider error: requisition still goes to the approver', async () => {
      srv.reviewer = { model: 'broken', complete: async () => { throw new Error('service unavailable') } }
      const r = await submitted('alice')
      expect(r.status).toBe('PENDING_APPROVAL')
      const [review] = await reviewsOf(r.ID)
      expect(review).toMatchObject({ status: 'FAILED', model: 'broken', recommendation: null })
    })

    test('invalid JSON twice: FAILED review, process continues', async () => {
      srv.reviewer = { model: 'chatty', complete: async () => ({ text: 'I think this looks fine!' }) }
      const r = await submitted('alice')
      expect(r.status).toBe('PENDING_APPROVAL')
      const [review] = await reviewsOf(r.ID)
      expect(review.status).toBe('FAILED')
      const { data } = await GET(`${BASE}/AuditLog?$filter=requisition_ID eq ${r.ID} and action eq 'AI_REVIEW'`, as('alice'))
      expect(data.value[0].note).toMatch(/AI review failed/)
    })
  })
})

// i18n of error messages

describe('i18n', () => {
  const submitAs = (ID, language) =>
    POST(`${BASE}/Requisitions(ID=${ID},IsActiveEntity=true)/${NS}.submit`, {}, {
      ...as('alice'),
      headers: { 'Accept-Language': language }
    })

  test('messages default to English', async () => {
    const r = await create('alice', { justification: 'Short one.' })
    const { messages } = await fails(submitAs(r.ID, 'en'))
    expect(messages).toEqual(['Justification needs at least 50 characters (has 10).'])
  })

  test('messages in Portuguese with Accept-Language: pt', async () => {
    const r = await create('alice', { justification: 'Short one.' })
    const { messages } = await fails(submitAs(r.ID, 'pt-BR'))
    expect(messages).toEqual(['A justificativa precisa ter pelo menos 50 caracteres (tem 10).'])
  })

  test('decision errors are translated too', async () => {
    const r = await submitted('alice')
    const { messages } = await fails(
      POST(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)/${NS}.reject`, {}, { ...as('bob'), headers: { 'Accept-Language': 'pt' } })
    )
    expect(messages).toEqual(['Informe um comentário para rejeitar.'])
  })
})

// editing guard and audit trail

describe('editing and audit', () => {
  test('requisition in approval cannot be edited', async () => {
    const r = await submitted('alice')
    expect((await fails(PATCH(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)`, { title: 'Changed' }, as('alice')))).status).toBe(409)
  })

  test('only the requester edits a draft', async () => {
    const r = await create('alice')
    expect((await fails(PATCH(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)`, { title: 'Changed' }, as('dave')))).status).toBe(403)
  })

  test('item changes update the total', async () => {
    const r = await create('alice')
    await POST(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)/items`, { IsActiveEntity: true, description: 'Cable', quantity: 2, unitPrice: 10 }, as('alice'))
    const { data: items } = await GET(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)/items?$orderby=description desc`, as('alice'))
    await PATCH(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)/items(ID=${items.value[0].ID},IsActiveEntity=true)`, { quantity: 5 }, as('alice'))
    const { data } = await GET(`${BASE}/Requisitions(ID=${r.ID},IsActiveEntity=true)`, as('alice'))
    expect(Number(data.totalAmount)).toBe(5020) // 5 x 1000 + 2 x 10
  })

  test('every status change is written to the audit log', async () => {
    const r = await submitted('alice')
    await act('bob', r.ID, 'approve', { comment: 'OK' })
    const { data } = await GET(
      `${BASE}/AuditLog?$filter=requisition_ID eq ${r.ID}&$orderby=timestamp,action`,
      as('alice')
    )
    expect(data.value.map((a) => a.action).sort()).toEqual(['AI_REVIEW', 'APPROVE', 'CREATE', 'S4_TRANSFER', 'SUBMIT'])
    expect(data.value.find((a) => a.action === 'APPROVE')).toMatchObject({ actor: 'bob', note: 'OK' })
  })
})

// S/4HANA transfer after approval

describe('S/4HANA transfer', () => {
  const audit = async (ID) =>
    (await GET(`${BASE}/AuditLog?$filter=requisition_ID eq ${ID}`, as('alice'))).data.value.map((a) => a.action)

  test('approval creates the purchase requisition in S/4HANA', async () => {
    const r = await submitted('alice')
    const { data } = await act('bob', r.ID, 'approve')
    expect(data).toMatchObject({ status: 'APPROVED', s4Status: 'TRANSFERRED' })
    expect(data.s4Number).toMatch(/^\d{10}$/)
    expect(await audit(r.ID)).toContain('S4_TRANSFER')
  })

  test('a failed transfer keeps the approval and can be retried by the approver', async () => {
    const srv = cds.services.RequisitionService
    srv.s4 = { entities: { A_PurchaseRequisitionHeader: 'A_PurchaseRequisitionHeader' }, run: async () => { throw new Error('S/4HANA unavailable') } }
    const r = await submitted('alice')
    let data
    try {
      data = (await act('bob', r.ID, 'approve')).data
    } finally {
      srv.s4 = undefined
    }
    expect(data).toMatchObject({ status: 'APPROVED', s4Status: 'FAILED', s4Number: null })
    expect(await audit(r.ID)).toContain('S4_TRANSFER_FAILED')

    expect((await fails(act('carol', r.ID, 'retryTransfer'))).status).toBe(403)
    const { data: retried } = await act('bob', r.ID, 'retryTransfer')
    expect(retried).toMatchObject({ s4Status: 'TRANSFERRED' })
  })

  test('retry is refused when nothing failed', async () => {
    const r = await submitted('alice')
    await act('bob', r.ID, 'approve')
    const { status, codes } = await fails(act('bob', r.ID, 'retryTransfer'))
    expect(status).toBe(409)
    expect(codes).toEqual(['TRANSFER_NOT_RETRYABLE'])
  })
})

// Process KPIs

describe('process KPIs', () => {
  test('kpis() reads the sample history', async () => {
    const { data } = await GET(`${BASE}/kpis()`, as('alice'))
    expect(data.total).toBeGreaterThanOrEqual(11)
    expect(data.decided).toBeGreaterThanOrEqual(8)
    expect(data.byStatus.find((s) => s.status === 'APPROVED').count).toBeGreaterThanOrEqual(7)
    expect(Number(data.aiAgreement)).toBeGreaterThan(0)
  })
})
