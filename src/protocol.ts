// The panel/editor <-> worker contract, declared once: the panel, the editor and the worker read it.
import type { Deck } from './model'
import type { AgentChoice } from './worker'

export type { AgentChoice, Deck }

declare module 'orca' {
  interface PluginRequests {
    /** The deck: cached unless `refresh` is set or nothing is cached yet. */
    'deck.get': { input: { refresh?: boolean }; output: Deck }
    /** A Your move action: copy a ready-to-run text, or ask for a review of one of your open PRs
     *  (by its URL): Copilot at Adaptive effort, or a new Orca workspace with the agent named. */
    'deck.act': {
      input: { kind: 'copy'; text: string } | { kind: 'copilotReview'; url: string } | { kind: 'agentReview'; url: string; agent: string }
      output: { ok: boolean; message: string }
    }
    /** The agents Orca finds installed, the default first; empty with a message when Orca can't say. */
    'deck.agents': { output: { agents: AgentChoice[]; message?: string } }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel and editor after the worker rebuilds the deck; null when it is too big to post: ask with `deck.get`. */
    'deck.changed': Deck | null
  }
}
