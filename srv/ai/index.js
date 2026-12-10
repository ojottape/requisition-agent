import cds from '@sap/cds'
import { MockReviewer } from './mock-reviewer.js'

/**
 * Create the AiReviewer chosen in configuration:
 *
 *   cds.requires['ai-reviewer'] = { kind: 'mock' | 'claude' | 'sap-genai-hub', ...options }
 *
 * Default is 'mock'. Run with the Claude reviewer:  cds watch --profile claude
 */
export async function createReviewer(config = cds.env.requires?.['ai-reviewer'] ?? {}) {
  const { kind = 'mock', ...options } = config

  switch (kind) {
    case 'mock':
      return new MockReviewer()

    case 'claude': {
      // Loaded on demand, so the SDK is not needed when the mock is in use.
      const { ClaudeReviewer } = await import('./claude-reviewer.js')
      return new ClaudeReviewer(options)
    }

    case 'sap-genai-hub':
      throw new Error('ai-reviewer kind "sap-genai-hub" is not implemented yet (phase 3b).')

    default:
      throw new Error(`Unknown ai-reviewer kind "${kind}". Use mock, claude or sap-genai-hub.`)
  }
}
