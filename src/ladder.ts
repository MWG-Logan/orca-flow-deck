// A plate page's "path to done": one rung per piece of work, top to bottom. A spec's rungs are its
// tickets in blocking order (flowview.ts); a PR plate's rungs are the PRs of its stack, bottom first
// (dview.ts). Each rung carries chips (a key and its status) and may carry rows of steps.

/** A chip's colour: done, in review, in progress, to do. */
export type ChipCat = 'done' | 'rev' | 'prog' | 'todo'

export type StepState = 'd' | 'c' | 'w' | 'na' | 'todo' | 'bad'
export type Step = { state: StepState; text: string }

export type PipeRow = { label: string; url: string; steps: Step[] }
export type RungChip = { key: string; status: string; cat: ChipCat; url: string }

export type Rung = {
  id: string
  title: string
  chips: RungChip[]
  state: 'dn' | 'cur' | 'fut'
  /** Who has the ball on the current rung: "you, then Robin". */
  who: string | null
  /** A small line under the title: "blocked by #102". */
  sub: string | null
  /** Beside the title, muted: "nested spec". */
  note: string | null
  rows: PipeRow[]
}

export type Ladder = {
  /** The strip's columns, left to right. */
  steps: string[]
  epic: { key: string; summary: string; status: string; cat: ChipCat; url: string } | null
  rungs: Rung[]
  progress: { done: number; rev: number; prog: number; todo: number; total: number } | null
}

