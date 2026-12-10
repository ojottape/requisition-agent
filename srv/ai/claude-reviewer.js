import Anthropic from '@anthropic-ai/sdk'

/**
 * AiReviewer backed by the Claude API (Anthropic SDK).
 *
 * Credentials come from the environment: ANTHROPIC_API_KEY, or a profile
 * created with `ant auth login`. Never put a key in the code or in git.
 */
export class ClaudeReviewer {
  constructor({ model = 'claude-opus-5-5', effort = 'medium', maxTokens = 16000, timeoutMs = 120_000 } = {}) {
    this.model = model
    this.effort = effort
    this.maxTokens = maxTokens
    this.client = new Anthropic({ timeout: timeoutMs })
  }

  async complete({ system, user, schema }) {
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: this.maxTokens,
      // If the model declines for safety reasons, the API retries on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: [{ role: 'user', content: user }],
      output_config: {
        effort: this.effort,
        format: { type: 'json_schema', schema }
      }
    })

    if (response.stop_reason === 'refusal') {
      throw new Error(`model declined the request (${response.stop_details?.category ?? 'no category'})`)
    }

    const text = response.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('')

    return { text, model: response.model }
  }
}
