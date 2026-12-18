// The deck's worker: a plain Node process Orca starts with the user's access (`trusted-worker`).
// It reads two sources through gh, both read-only, and keeps the deck current. An empty setting is
// filled in from this computer (detect.ts: your login from gh, repositories from Orca's projects), and
// a source with nothing set or found is off, never read or reported as an error:
//   - your PRs (`githubAuthor` and `repos`): one batched `gh api graphql` call (open, and merged in
//     the last two days), every `ghMinutes` and on a manual refresh; review-thread authors are looked
//     up once per thread and kept (threads.ts);
//   - the Pocock flow (`flowRepos`): each repository's specs, tickets and PRs (flow.ts), on the same
//     timer, right after your PRs, read again only when a cheap change check says it changed.
// Every read spends the user's GitHub points, so none starts while the budget is paused (budget.ts):
// a low hour, or GitHub refusing for its rate limit. The deck keeps the last read and says until when.
// Each rebuild is posted to open panels and editors as `deck.changed`, cached in orca.storage (trimmed
// to Orca's size limit, store.ts; a refused write is logged and the deck carries on), and
// summarised in the status bar item (which also keeps this worker running). The worker keeps the
// last PR snapshot, so the changes between two reads (checks went green, a review came in) become
// Activity (events.ts).
// Nothing here changes a repository's code or any file. The actions are Copy (a Your move command on
// the clipboard), and, on a PR waiting for review, asking for one: a Copilot review at Adaptive
// effort (`gh api … copilot-code-review`), or a new Orca workspace on the PR's branch with an agent
// you pick and a review prompt.
import { execFile, spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { access } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { flowProbeQuery, flowSignatures, parseFlow, readFlow, type Flow } from './flow'
import { afterAnswer, afterError, OPEN, paused, pausedMessage, rateLimitOf, type Budget } from './budget'
import { authorsFromAnswer, knownAuthors, LOOKUP_MAX, pruneAuthors, threadAuthorQuery, unknownThreadIds, withThreadAuthors, type ThreadAuthors } from './threads'
import { effective, NOTHING, repoFromRemotes, type Detected, type Effective } from './detect'
import { buildDeck, historyFromGql, mergeAnswers, PR_QUERY, prSearchBatches, prsFromGql, statusText, type Deck, type GqlAnswer, type LinkContext, type SourceError } from './model'
import { diffPrs, FEED_HOURS, snapPrs, type PrSnap, type StoredEvent } from './events'
import { parsePeople } from './prs'
import { bytesOf, fitHistory, fits, fitSources } from './store'
import './protocol'

export type Deps = {
  /** Runs `gh api graphql` with string variables and returns the parsed answer. */
  ghGraphql(ghPath: string, query: string, vars: Record<string, string>): Promise<unknown>
  /** Puts text on the clipboard with the system's own tool: the sandboxed frame has no reliable DOM clipboard. */
  copy(text: string): Promise<void>
  /** Runs gh with these arguments and returns what it printed. */
  ghRun(ghPath: string, args: string[]): Promise<string>
  /** The agent CLIs Orca finds installed (`orca agent installed`); plugins have no host call for it. */
  orcaAgents(orcaPath: string): Promise<AgentChoice[]>
  /** The login `gh` is signed in as (`gh api user`). */
  ghLogin(ghPath: string): Promise<string>
  /** A checkout's remote URLs, as `git config --get-regexp ^remote\..*\.url$` prints them. */
  gitRemotes(dir: string): Promise<string>
  /** Whether a file exists. */
  isFile(path: string): Promise<boolean>
  now(): number
  /** Today's date in local time, YYYY-MM-DD. */
  today(): string
  debounceMs: number
}

// The usual tool folders first: a worker Orca starts from the GUI may get a minimal PATH. Windows
// has none of these folders, separates PATH with ";" and spells the variable "Path": setting a second
// "PATH" there would leave the child with two.
const TOOL_DIRS = process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin', `${homedir()}/.local/bin`, '/usr/bin', '/bin', '/usr/sbin', '/sbin']
export function toolEnv(extra: Record<string, string> = {}, base: NodeJS.ProcessEnv = process.env, dirs = TOOL_DIRS, sep = delimiter): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, ...extra }
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
  env[key] = [...dirs, env[key] ?? ''].filter(Boolean).join(sep)
  return env
}

function run(file: string, args: string[], timeout: number, extra?: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, env: toolEnv(extra), maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      // gh's own words first ("gh: HTTP 502"): the command line itself is long and says nothing.
      if (error) reject(new Error(String(stderr).trim().slice(0, 300) || `${file} ${args[0] ?? ''} failed: ${error.message.slice(0, 200)}`))
      else resolve(String(stdout))
    })
  })
}

/** The clipboard tools to try, in order. */
const CLIPBOARD: [string, string[]][] =
  process.platform === 'darwin' ? [['pbcopy', []]] : process.platform === 'win32' ? [['clip', []]] : [['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['-ib']]]

function pipeTo(file: string, args: string[], text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ['pipe', 'ignore', 'ignore'], env: toolEnv() })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${file} exited ${code}`))))
    child.stdin.on('error', () => undefined)
    child.stdin.end(text)
  })
}

const realDeps: Deps = {
  ghGraphql: async (gh, query, vars) => {
    const args = ['api', 'graphql', '-f', `query=${query}`]
    for (const [k, v] of Object.entries(vars)) args.push('-f', `${k}=${v}`)
    return JSON.parse(await run(gh, args, 30_000))
  },
  ghLogin: async (gh) => (await run(gh, ['api', 'user', '--jq', '.login'], 15_000)).trim(),
  ghRun: (gh, args) => run(gh, args, 30_000),
  orcaAgents: async (orcaPath) => agentsFrom(JSON.parse(await run(orcaPath, ['agent', 'installed', '--json'], 20_000))),
  gitRemotes: (dir) => run('git', ['-C', dir, 'config', '--get-regexp', '^remote\\..*\\.url$'], 10_000).catch(() => ''),
  isFile: (path) => access(path).then(() => true, () => false),
  copy: async (text) => {
    let failed: unknown
    for (const [file, args] of CLIPBOARD) {
      try {
        return await pipeTo(file, args, text)
      } catch (error) {
        failed = error
      }
    }
    throw failed
  },
  now: () => Date.now(),
  today: () => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  },
  debounceMs: 1500
}

/** The same defaults as orca-plugin.json. An empty one is a source that is off. */
export const DEFAULTS = {
  githubAuthor: '',
  repos: '',
  flowRepos: '',
  people: '',
  ghMinutes: 3,
  ghPath: 'gh',
  orcaPath: 'orca',
  agentReviewPrompt: ''
}
export type Settings = typeof DEFAULTS

/** "~/bin/gh" -> "/home/me/bin/gh". */
const expand = (path: string) => path.trim().replace(/^~(?=[/\\]|$)/, homedir())
/** "a/b, c/d" or one per line -> the ones shaped owner/name, each once. */
const ownerNames = (text: string) => [...new Set(text.split(/[\s,]+/).filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r)))]
const repoList = (s: Settings) => ownerNames(s.repos)

/** The settings as the worker uses them: paths expanded, and what an empty one stands for filled in. */
export function resolveSettings(raw: Partial<Record<keyof Settings, unknown>>): Settings {
  const s = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const value = raw[key]
    if (value !== undefined && value !== null && value !== '') (s as Record<string, unknown>)[key] = value
  }
  s.ghPath = expand(s.ghPath)
  s.orcaPath = expand(s.orcaPath)
  s.githubAuthor = s.githubAuthor.trim().replace(/^@/, '')
  return s
}

/** The repositories whose Pocock flow the deck reads: owner/name, one per line or with commas. */
export const flowRepoList = (s: Settings): string[] => ownerNames(s.flowRepos)

/** The settings with each empty one filled in from what was found on this computer. */
export const effectiveOf = (s: Settings, found: Detected = NOTHING): Effective =>
  effective({ author: s.githubAuthor, repos: repoList(s), flowRepos: flowRepoList(s) }, found)

/** Which sources are on: set in the settings, or found. */
export function sourcesOn(s: Settings, found: Detected = NOTHING): { github: boolean; flow: boolean } {
  const e = effectiveOf(s, found)
  return { github: !!e.author && e.repos.length > 0, flow: e.flowRepos.length > 0 }
}

/** What the settings say about your setup, for the model. */
export function contextOf(s: Settings, found: Detected = NOTHING): LinkContext {
  return { repos: effectiveOf(s, found).repos }
}

export type AgentChoice = { id: string; name: string; default: boolean }

/** `orca agent installed --json` -> the agents, the default first. */
export function agentsFrom(answer: unknown): AgentChoice[] {
  const rows = ((answer as { result?: { agents?: unknown } })?.result?.agents ?? []) as Partial<AgentChoice>[]
  const agents = (Array.isArray(rows) ? rows : [])
    .filter((a) => typeof a?.id === 'string' && a.id)
    .map((a) => ({ id: a.id as string, name: typeof a.name === 'string' && a.name ? a.name : (a.id as string), default: a.default === true }))
  return agents.sort((a, b) => Number(b.default) - Number(a.default))
}

/** What an agent review is told when the setting is empty. */
export const REVIEW_PROMPT =
  'Review pull request {url} ({repo}#{number}, "{title}"). This workspace is a new branch started from its branch, {head}. Read the PR description and the diff against {base}, then report what you find here, most severe first. Do not push, comment on GitHub, approve or merge.'

/** The review prompt with {url}, {repo}, {number}, {title}, {head} and {base} filled in. */
export function reviewPrompt(template: string, pr: { url: string; repo: string; number: number; title: string; head: string; base: string }): string {
  const fill: Record<string, string> = { url: pr.url, repo: pr.repo, number: String(pr.number), title: pr.title, head: pr.head, base: pr.base }
  return (template.trim() || REVIEW_PROMPT).replace(/\{(url|repo|number|title|head|base)\}/g, (_, k: string) => fill[k])
}

/** The file setup-matt-pocock-skills writes: a checkout that has it runs the flow. */
const FLOW_MARK = join('docs', 'agents', 'triage-labels.md')

type Sources = {
  gh: GqlAnswer | null
  ghAt: number | null
  /** The Pocock flow of each `flowRepos` repository, read on the GitHub timer. */
  flows: Flow[]
  flowAt: number | null
}

/** The last PR snapshot, and the changes seen between reads. */
type History = { prs: PrSnap | null; events: StoredEvent[] }

/** Keeps the events inside the feed's window, at most `HISTORY_MAX`. */
function pruneHistory(events: StoredEvent[], now: number): StoredEvent[] {
  return events.filter((e) => now - e.at <= FEED_HOURS * 3_600_000).slice(-HISTORY_MAX)
}
const HISTORY_MAX = 300

const DECK_KEY = 'deck'
const SOURCES_KEY = 'sources'
const HISTORY_KEY = 'history'
const DECK_VERSION = 8

/** A flow read older than this is read again even when the change check sees nothing new. */
const FLOW_MAX_AGE = 30 * 60_000
/** Where the budget's pause shows on the deck (a GitHub source, so the PR source reads not ok). */
const BUDGET_SOURCE = 'github budget'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300)

let teardown: (() => void) | undefined

export function createActivate(deps: Deps) {
  return function activate(orca: OrcaWorkerApi): void {
    teardown?.()
    const disposers: (() => void)[] = []
    let alive = true
    teardown = () => {
      alive = false
      disposers.splice(0).forEach((d) => d())
    }

    const sources: Sources = { gh: null, ghAt: null, flows: [], flowAt: null }
    let budget: Budget = OPEN
    // Review-thread authors seen so far (threads.ts), seeded from the stored answer.
    let authors: ThreadAuthors = new Map()
    // Each flow repository's last full read, with the change-check signature it was read at.
    const flowReads = new Map<string, { sig: string | null; at: number; flow: Flow }>()
    let history: History = { prs: null, events: [] }
    const errors = new Map<string, string>()
    // What an empty setting stands for, found again on every refresh (detect.ts).
    let found: Detected = NOTHING
    // The Orca project of each repository found, for an agent review's new workspace.
    const projects = new Map<string, string>()
    // The installed agents, asked once until Orca answers.
    let agents: AgentChoice[] | null = null
    // gh's login only changes with `gh auth`: asked once per gh command until it answers.
    const logins = new Map<string, string>()
    // The last deck built: what panels get, whether or not storage took it.
    let latest: Deck | null = null
    const unsaved = new Map<string, string>()
    // What an older version stored (firstmate's files, backlog events) is left behind: only the
    // GitHub answer and the PR changes are taken back.
    const loaded = Promise.all([
      orca.storage
        .get(SOURCES_KEY)
        .then((stored) => {
          const old = stored as Partial<Sources> | null
          if (old && typeof old === 'object' && old.gh && typeof old.gh === 'object') {
            sources.gh = old.gh
            sources.ghAt = typeof old.ghAt === 'number' ? old.ghAt : null
            authors = knownAuthors(old.gh)
          }
        })
        .catch(() => undefined),
      orca.storage
        .get(HISTORY_KEY)
        .then((stored) => {
          const old = stored as Partial<History> | null
          if (!old || typeof old !== 'object') return
          history = { prs: old.prs && typeof old.prs === 'object' ? old.prs : null, events: (Array.isArray(old.events) ? old.events : []).filter((e) => e?.kind === 'pr') }
        })
        .catch(() => undefined)
    ])

    async function settings(): Promise<Settings> {
      return resolveSettings(((await orca.settings.get().catch(() => ({}))) ?? {}) as Partial<Record<keyof Settings, unknown>>)
    }

    /** Stores one value. Storage is only the next start's cache: a refused write is logged (once per reason), never thrown. */
    async function save(key: string, value: unknown): Promise<void> {
      try {
        await orca.storage.set(key, value as never)
        unsaved.delete(key)
      } catch (error) {
        const why = message(error)
        if (unsaved.get(key) !== why) orca.log(`not stored: ${key} (${bytesOf(value)} bytes): ${why}`)
        unsaved.set(key, why)
      }
    }

    /**
     * Fills `found` from this computer: gh's login when the setting is empty, and Orca's local Git
     * projects (needs workspace:read; without it, or on an older Orca, nothing is found).
     */
    async function detect(s: Settings): Promise<void> {
      let login = logins.get(s.ghPath) ?? null
      if (!login && !s.githubAuthor) {
        login = await deps.ghLogin(s.ghPath).then((l) => l.trim().replace(/^@/, '') || null, () => null)
        if (login) logins.set(s.ghPath, login)
      }
      const listed = (await orca.host.call('project.list', undefined).catch(() => null)) as { projects?: { id: string; kind: string; path: string; hostId: string | null; hidden?: boolean }[] } | null
      const local = (listed?.projects ?? []).filter((p) => p.kind === 'git' && !p.hidden && (p.hostId === 'local' || p.hostId === null) && p.path)
      const rows = await Promise.all(
        local.map(async (p) => {
          const repo = repoFromRemotes(await deps.gitRemotes(p.path).catch(() => ''))
          return { repo, projectId: p.id, flow: !!repo && (await deps.isFile(join(p.path, FLOW_MARK)).catch(() => false)) }
        })
      )
      projects.clear()
      for (const r of rows) if (r.repo && r.projectId && !projects.has(r.repo)) projects.set(r.repo, r.projectId)
      const repos = [...new Set(rows.flatMap((r) => (r.repo ? [r.repo] : [])))]
      const flowRepos = [...new Set(rows.flatMap((r) => (r.repo && r.flow ? [r.repo] : [])))]
      found = { login, repos, flowRepos }
    }

    async function build(): Promise<Deck> {
      const s = await settings()
      const on = sourcesOn(s, found)
      const e = effectiveOf(s, found)
      const deck = buildDeck({
        now: deps.now(),
        today: deps.today(),
        ctx: contextOf(s, found),
        gh: on.github ? sources.gh : null,
        ghAt: sources.ghAt,
        me: e.author,
        on,
        flows: on.flow ? sources.flows.filter((f) => e.flowRepos.includes(f.repo)) : [],
        flowAt: sources.flowAt,
        errors: [...errors].map(([source, msg]): SourceError => ({ source, message: msg })),
        people: parsePeople(s.people),
        stored: history.events
      })
      latest = deck
      return deck
    }

    async function publish(): Promise<Deck> {
      const deck = await build()
      const small = fits(deck)
      // Orca drops a post over its limit; a request's answer may be larger, so open decks ask instead.
      orca.panels.post('deck.changed', small ? deck : null)
      // The flow is rebuilt by the first GitHub read after a restart: it is not stored.
      await save(SOURCES_KEY, fitSources({ ...sources, flows: [] }))
      await save(HISTORY_KEY, fitHistory(history))
      // Too big to store: a restart rebuilds it from the sources rather than show an old one.
      if (small) await save(DECK_KEY, deck)
      else await orca.storage.delete(DECK_KEY).catch(() => undefined)
      // Desktop only and absent in some hosts: a status bar miss must not fail the refresh.
      await orca.host.call('statusBar.update', { id: 'deck', ...statusText(deck) }).catch(() => undefined)
      return deck
    }

    async function loadGh(): Promise<void> {
      const s = await settings()
      if (!sourcesOn(s, found).github) return void errors.delete('github')
      const e = effectiveOf(s, found)
      try {
        // One call per batch of repositories that fits GitHub's search limit, one after another.
        const parts: GqlAnswer[] = []
        for (const vars of prSearchBatches(e.author, e.repos, deps.today())) {
          const part = (await deps.ghGraphql(s.ghPath, PR_QUERY, vars)) as GqlAnswer & { errors?: { message: string }[] }
          if (!part?.data) throw new Error(part?.errors?.[0]?.message ?? 'gh returned no data')
          budget = afterAnswer(budget, rateLimitOf(part), deps.now())
          parts.push(part)
        }
        let answer = mergeAnswers(parts)
        // The authors of threads not seen before, 100 to a lookup; the rest are kept from earlier reads.
        const missing = unknownThreadIds(answer, authors)
        for (let i = 0; i < missing.length; i += LOOKUP_MAX) {
          const ids = missing.slice(i, i + LOOKUP_MAX)
          for (const [id, author] of authorsFromAnswer(await deps.ghGraphql(s.ghPath, threadAuthorQuery(ids), {}), ids)) authors.set(id, author)
        }
        answer = withThreadAuthors(answer, authors)
        authors = pruneAuthors(authors, answer)
        sources.gh = answer
        sources.ghAt = deps.now()
        // What changed on the PRs since the last read joins Activity; a merge is its own event (any in
        // the two-day history, so one just before midnight is not taken for a close).
        const { open } = prsFromGql(answer)
        const snap = snapPrs(open)
        history.events = pruneHistory([...history.events, ...diffPrs(history.prs, snap, historyFromGql(answer).map((m) => m.url), deps.now())], deps.now())
        history.prs = snap
        errors.delete('github')
      } catch (error) {
        errors.set('github', message(error))
        budget = afterError(budget, message(error), deps.now())
      }
    }

    /** The Pocock flow of each `flowRepos` repository (flow.ts): read-only GraphQL through gh. */
    async function loadFlow(): Promise<void> {
      const s = await settings()
      const repos = effectiveOf(s, found).flowRepos
      for (const name of [...errors.keys()]) if (name.startsWith('flow ') && !repos.includes(name.slice(5))) errors.delete(name)
      if (!repos.length) {
        sources.flows = []
        return
      }
      // The PR read may just have paused the budget: keep the last flows and ask GitHub nothing.
      if (paused(budget, deps.now())) return
      const gql = (query: string, vars: Record<string, string>) => deps.ghGraphql(s.ghPath, query, vars)
      // The change check first: a repository is read in full only when it changed or its read is old.
      let sigs: Record<string, string | null> = {}
      try {
        const probe = await gql(flowProbeQuery(repos), {})
        budget = afterAnswer(budget, rateLimitOf(probe), deps.now())
        sigs = flowSignatures(repos, probe)
      } catch (error) {
        // Without it every repository is read in full, unless GitHub refused for its rate limit.
        budget = afterError(budget, message(error), deps.now())
        if (paused(budget, deps.now())) return
      }
      const flows: Flow[] = []
      for (const repo of repos) {
        const kept = flowReads.get(repo)
        const sig = sigs[repo] ?? null
        const fresh = kept && sig !== null && kept.sig === sig && deps.now() - kept.at < FLOW_MAX_AGE
        // Paused by an earlier repository's refusal: the rest keep their last read, without an error of their own.
        if (kept && (fresh || paused(budget, deps.now()))) {
          flows.push(kept.flow)
          if (fresh) errors.delete(`flow ${repo}`)
          continue
        }
        if (paused(budget, deps.now())) continue
        try {
          const flow = parseFlow(await readFlow(gql, repo))
          flowReads.set(repo, { sig, at: deps.now(), flow })
          flows.push(flow)
          errors.delete(`flow ${repo}`)
        } catch (error) {
          errors.set(`flow ${repo}`, message(error))
          budget = afterError(budget, message(error), deps.now())
          // Keep the last good read of a repository that failed this time.
          const old = kept?.flow ?? sources.flows.find((f) => f.repo === repo)
          if (old) flows.push(old)
        }
      }
      for (const repo of [...flowReads.keys()]) if (!repos.includes(repo)) flowReads.delete(repo)
      sources.flows = flows
      sources.flowAt = deps.now()
    }

    // One run per source at a time; a trigger during a run queues exactly one more.
    function serial(load: () => Promise<void>) {
      let running: Promise<Deck> | null = null
      let again = false
      const go = (): Promise<Deck> => {
        if (running) {
          again = true
          return running
        }
        running = (async () => {
          await loaded
          await load()
          return publish()
        })().finally(() => {
          running = null
          if (again) {
            again = false
            void go().catch((e) => orca.log(`refresh failed: ${message(e)}`))
          }
        })
        return running
      }
      return go
    }
    const refresh = serial(async () => {
      await detect(await settings())
      // Paused: no read at all, from any trigger; the deck keeps the last read and says until when.
      if (paused(budget, deps.now())) return void errors.set(BUDGET_SOURCE, pausedMessage(budget))
      await loadGh()
      await loadFlow()
      if (paused(budget, deps.now())) errors.set(BUDGET_SOURCE, pausedMessage(budget))
      else errors.delete(BUDGET_SOURCE)
    })
    const quietly = (p: Promise<unknown>) => void p.catch((e) => orca.log(`refresh failed: ${message(e)}`))

    let first: Promise<Deck> | null = null

    orca.panels.handle('deck.get', async (input) => {
      if (input?.refresh) return refresh()
      if (latest) return latest
      const cached = (await orca.storage.get(DECK_KEY).catch(() => null)) as Deck | null
      if (cached && cached.version === DECK_VERSION) return cached
      await loaded
      if (sources.gh) return build()
      return (first ??= refresh())
    })

    // A Your move action: copy a command, or ask for a review of one of your PRs.
    orca.panels.handle('deck.act', async (input) => {
      if (input?.kind === 'copilotReview') return copilotReview(input.url)
      if (input?.kind === 'agentReview') return agentReview(input.url, input.agent)
      if (input?.kind !== 'copy') return { ok: false, message: 'Unknown action' }
      try {
        await deps.copy(String(input.text ?? ''))
        return { ok: true, message: 'Copied' }
      } catch (error) {
        return { ok: false, message: `Copy failed: ${message(error)}` }
      }
    })

    orca.panels.handle('deck.agents', async () => {
      if (agents?.length) return { agents }
      const s = await settings()
      try {
        agents = await deps.orcaAgents(s.orcaPath)
        return { agents }
      } catch (error) {
        orca.log(`orca agent installed: ${message(error)}`)
        return { agents: [], message: `Could not list Orca's agents: ${message(error)}` }
      }
    })

    /** One of your open PRs on the deck, by its URL. */
    const prByUrl = (url: unknown) => (typeof url === 'string' ? latest?.prs.find((p) => p.url === url) : undefined)

    async function copilotReview(url: unknown): Promise<{ ok: boolean; message: string }> {
      const pr = prByUrl(url)
      if (!pr) return { ok: false, message: 'That PR is no longer on the deck' }
      const s = await settings()
      try {
        await deps.ghRun(s.ghPath, ['api', '-X', 'POST', `repos/${pr.repo}/pulls/${pr.number}/copilot-code-review`, '-f', 'review_effort=adaptive'])
        return { ok: true, message: `Copilot review (Adaptive) requested on #${pr.number}` }
      } catch (error) {
        return { ok: false, message: `Copilot review not requested: ${message(error)}` }
      }
    }

    async function agentReview(url: unknown, agent: unknown): Promise<{ ok: boolean; message: string }> {
      const pr = prByUrl(url)
      if (!pr) return { ok: false, message: 'That PR is no longer on the deck' }
      if (typeof agent !== 'string' || !/^[\w.-]{1,40}$/.test(agent)) return { ok: false, message: 'Pick an agent' }
      const projectId = projects.get(pr.repo)
      if (!projectId) return { ok: false, message: `${pr.repo} is not a project in Orca: add it to start an agent review` }
      const s = await settings()
      const name = `review-${pr.repo.split('/')[1]}-${pr.number}`
      try {
        await orca.host.call('workspace.create', {
          projectId,
          name,
          ...(pr.head ? { baseBranch: `origin/${pr.head}` } : {}),
          agent,
          prompt: reviewPrompt(s.agentReviewPrompt, pr)
        })
        const label = agents?.find((a) => a.id === agent)?.name ?? agent
        return { ok: true, message: `${label} is reviewing #${pr.number} in workspace ${name}` }
      } catch (error) {
        return { ok: false, message: `Agent review not started: ${message(error)}` }
      }
    }

    orca.commands.register('flow-deck.refresh', async () => {
      const deck = await refresh()
      return `deck refreshed: ${deck.d.counts.plates} plates, ${deck.d.moves.length} need you`
    })

    // A changed setting (names, repos) redraws at once from the sources in hand, then, once typing
    // pauses, reads every source again: it may have turned one on, or moved it.
    let settingsPending: ReturnType<typeof setTimeout> | undefined
    const settingsSub = orca.settings.onDidChange?.(() => {
      quietly(loaded.then(publish))
      if (settingsPending) clearTimeout(settingsPending)
      settingsPending = setTimeout(() => alive && quietly(refresh()), deps.debounceMs)
    })
    if (settingsSub) disposers.push(() => settingsSub.dispose())
    disposers.push(() => settingsPending && clearTimeout(settingsPending))

    void settings().then((s) => {
      if (!alive) return
      const timer = setInterval(() => quietly(refresh()), Math.min(30, Math.max(1, Number(s.ghMinutes))) * 60_000)
      timer.unref?.()
      disposers.push(() => clearInterval(timer))
      first ??= refresh()
      quietly(first)
    })
  }
}

export function deactivate(): void {
  teardown?.()
  teardown = undefined
}

export default createActivate(realDeps)
