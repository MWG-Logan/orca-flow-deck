// What an empty setting stands for: your login from gh, and repositories from Orca's own projects.
// The worker gathers the facts (detected below); this file only decides what they mean, so a filled-in
// setting always wins over a guess.
//   - GitHub login: the account `gh` is signed in as (`gh api user`). Git's user.name is a display
//     name, not a login, so it is not used.
//   - Repositories: every local Git project in Orca whose remote is on github.com.
//   - Flow repositories: those of them whose checkout has docs/agents/triage-labels.md, the file
//     setup-matt-pocock-skills writes. Reading a repository's flow is heavy (every open issue), and a
//     repository without the flow would only turn its issues into nonsense specs, so no other
//     repository is guessed.

/** What the worker found on this computer. */
export type Detected = {
  /** The login `gh` is signed in as, or null when it could not tell. */
  login: string | null
  /** owner/name of each Orca project with a GitHub remote, each once. */
  repos: string[]
  /** The subset of `repos` whose checkout runs the Pocock flow. */
  flowRepos: string[]
}

export const NOTHING: Detected = { login: null, repos: [], flowRepos: [] }

/** Where each value the deck uses came from. */
export type Origin = 'setting' | 'detected' | 'none'

export type Effective = {
  author: string
  repos: string[]
  flowRepos: string[]
  from: { author: Origin; repos: Origin; flowRepos: Origin }
}

const origin = (set: boolean, found: boolean): Origin => (set ? 'setting' : found ? 'detected' : 'none')

/** The settings, with each empty one filled in from what was detected. */
export function effective(set: { author: string; repos: string[]; flowRepos: string[] }, found: Detected): Effective {
  const author = set.author || found.login || ''
  const repos = set.repos.length ? set.repos : found.repos
  const flowRepos = set.flowRepos.length ? set.flowRepos : found.flowRepos
  return {
    author,
    repos,
    flowRepos,
    from: { author: origin(!!set.author, !!found.login), repos: origin(set.repos.length > 0, found.repos.length > 0), flowRepos: origin(set.flowRepos.length > 0, found.flowRepos.length > 0) }
  }
}

/**
 * owner/name from a github.com remote URL, in any of the shapes git accepts: https, ssh://, and
 * git@github.com:owner/name. Null for any other host.
 */
export function githubRepoOf(url: string): string | null {
  const m = url.trim().match(/^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|git@)github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i)
  return m ? `${m[1]}/${m[2]}` : null
}

/**
 * The repository a project stands for, from `git config --get-regexp ^remote\..*\.url$` output
 * ("remote.origin.url https://..." per line): origin first, then upstream, then any other.
 */
export function repoFromRemotes(configOutput: string): string | null {
  const remotes = new Map<string, string>()
  for (const line of configOutput.split(/\r?\n/)) {
    const m = line.trim().match(/^remote\.(.+)\.url\s+(\S+)$/)
    if (m) remotes.set(m[1], m[2])
  }
  const order = ['origin', 'upstream', ...[...remotes.keys()].filter((k) => k !== 'origin' && k !== 'upstream')]
  for (const name of order) {
    const repo = remotes.has(name) ? githubRepoOf(remotes.get(name)!) : null
    if (repo) return repo
  }
  return null
}
