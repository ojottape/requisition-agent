/**
 * Deterministic AiReviewer for tests and local development. No network, no key.
 *
 * It reads the same user message a real model gets and applies simple
 * heuristics, then answers with JSON text, so the answer goes through the
 * same parsing and validation as a real model's answer.
 */
export class MockReviewer {
  model = 'mock-reviewer'

  async complete({ user }) {
    const total = Number(/Total: ([\d.]+)/.exec(user)?.[1] ?? 0)
    const neededBy = /Needed by: (\d{4}-\d{2}-\d{2})/.exec(user)?.[1]
    const justification = /Justification: (.*)/.exec(user)?.[1] ?? ''
    const quotes = (user.match(/<attachment type="QUOTE"/g) ?? []).length
    const specs = (user.match(/<attachment type="SPEC"/g) ?? []).length

    const risks = []
    if (neededBy) {
      const days = Math.round((Date.parse(neededBy) - Date.parse(new Date().toISOString().slice(0, 10))) / 86400000)
      if (days < 14) risks.push(`Short lead time: needed in ${days} days.`)
    }
    if (justification.length < 100) risks.push('Justification is brief; the business need may be unclear to the approver.')
    if (total > 5000 && specs === 0) risks.push('No technical specification attached for a purchase above 5000.')

    const recommendation = risks.length >= 2 ? 'RETURN' : 'APPROVE'
    const answer = {
      summary: `Requisition of ${total} with ${quotes} quote(s) attached.`,
      risks,
      recommendation,
      rationale:
        recommendation === 'APPROVE'
          ? 'No blocking issues found by the mock reviewer.'
          : 'The mock reviewer found two or more issues the requester should address.',
      confidence: recommendation === 'APPROVE' ? 0.8 : 0.6
    }
    return { text: JSON.stringify(answer), model: this.model }
  }
}
