import cds from '@sap/cds'
import { MockReviewer } from './mock-reviewer.js'

/**
 * Create the AiReviewer chosen in configuration:
 *
 *   cds.requires['ai-reviewer'] = { kind: 'mock' | 'claude', ...options }
 *
 * Default is 'mock'. Claude: cds watch --profile claude
 */
export async function createReviewer(config = cds.env.requires?.['ai-reviewer'] ?? {}) {
  const { kind = 'mock', ...options } = config

  switch (kind) {
    case 'mock':
      return new MockReviewer()

    case 'claude': {
      // Loaded on demand: the SDK is only needed for this reviewer.
      const { ClaudeReviewer } = await import('./claude-reviewer.js')
      return new ClaudeReviewer(options)
    }

    default:
      throw new Error(`Unknown ai-reviewer kind "${kind}". Use mock or claude.`)
  }
}
