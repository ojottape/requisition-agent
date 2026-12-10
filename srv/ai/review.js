import { PROMPT_VERSION, REVIEW_SCHEMA, SYSTEM_PROMPT, buildUserMessage, parseReview, validateReview } from './prompt.js'

export const MAX_ATTEMPTS = 2 // first try + 1 retry on an invalid answer

/**
 * Run the AI review with any AiReviewer.
 *
 * An AiReviewer is any object with:
 *   model: string                                   - default model name, for the record
 *   complete({ system, user, schema }): Promise<{ text: string, model?: string }>
 *
 * Never throws. Returns either
 *   { status: 'SUCCESS', review, model, promptVersion, attempts }
 * or
 *   { status: 'FAILED', error, model, promptVersion, attempts }
 */
export async function runReview(reviewer, input, { maxAttempts = MAX_ATTEMPTS } = {}) {
  const request = { system: SYSTEM_PROMPT, user: buildUserMessage(input), schema: REVIEW_SCHEMA }
  let model = reviewer?.model ?? 'unknown'
  let error

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let text
    try {
      const answer = await reviewer.complete(request)
      text = answer?.text
      if (answer?.model) model = answer.model
    } catch (e) {
      // Provider errors (network, auth, refusal) are not retried here:
      // the SDK already retries transient errors. The process goes on without AI.
      return { status: 'FAILED', error: `reviewer error: ${e.message}`, model, promptVersion: PROMPT_VERSION, attempts: attempt }
    }

    const parsed = parseReview(text)
    if (parsed.error) {
      error = parsed.error
      continue
    }
    const problems = validateReview(parsed.value)
    if (problems.length) {
      error = `invalid answer: ${problems.join('; ')}`
      continue
    }

    const { summary, risks, recommendation, rationale, confidence } = parsed.value
    return {
      status: 'SUCCESS',
      review: { summary, risks, recommendation, rationale, confidence },
      model,
      promptVersion: PROMPT_VERSION,
      attempts: attempt
    }
  }

  return { status: 'FAILED', error, model, promptVersion: PROMPT_VERSION, attempts: maxAttempts }
}
