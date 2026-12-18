// The panel/editor <-> worker contract, declared once: the panel, the editor and the worker read it.
import type { Deck } from './model'

export type { Deck }

declare module 'orca' {
  interface PluginRequests {
    /** The deck: cached unless `refresh` is set or nothing is cached yet. */
    'deck.get': { input: { refresh?: boolean }; output: Deck }
    /** Copies a ready-to-run text (a Your move command) to the clipboard. */
    'deck.act': {
      input: { kind: 'copy'; text: string }
      output: { ok: boolean; message: string }
    }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel and editor after the worker rebuilds the deck; null when it is too big to post: ask with `deck.get`. */
    'deck.changed': Deck | null
  }
}
