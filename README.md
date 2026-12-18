# Flow Deck for Orca

A plugin for the Orca desktop app. It puts your open GitHub pull requests and your repositories' [Pocock flow](https://www.aihero.dev/skills) on one page, and works out from live GitHub facts which of it is waiting for *you*.

GitHub is the one source, through the `gh` you are already signed in to. The deck only reads, with one exception you press yourself: asking for a review of one of your PRs (see [Review actions](#review-actions)).

**Credit:** this plugin started as [@NullCubed](https://github.com/NullCubed)'s Orca deck for firstmate. This version keeps his page, rail and plate design, takes out firstmate and Jira, and adds the Pocock flow reader and auto-detection.

All test data lives in `src/fixtures`, a made-up kite shop in 2030. No person, company, repository or ticket in this folder is real.

## What it shows

A **plate** is one piece of work: a spec from the flow, a repository's backlog of tickets no spec holds, or one of your PRs (a stack of PRs counts as one plate).

| Part | What is in it |
| --- | --- |
| Rail (left) | Every plate, grouped: your move, running, with others, stale. Each has a reason and a 36-hour activity line. |
| Your move | Only the things where you act next, one button each: an approved PR to merge, a failing check, conflicts, a PR nobody was asked to review, new issues to triage, tickets ready for a human, a spec ready to ship, a landed ticket to close. |
| Activity | The last 36 hours in plain words: merges, approvals, review requests you made, and what changed on your PRs between two reads. |
| A plate's page | The path to done. For a spec, its tickets in blocking order with their real status. For a PR plate, the PRs of the stack, bottom first. |

The buttons open a PR or issue in your browser, or copy a command (such as `gh issue close`) for you to run.

### Review actions

A **Request review** row has a **▾** next to **Open PR**. It offers two ways to ask for a review:

| Action | What it does |
| --- | --- |
| Request Copilot review (Adaptive) | The same as choosing Copilot with **Adaptive** effort under the PR's **Reviewers** and pressing **Request**: `gh api -X POST repos/<owner>/<repo>/pulls/<n>/copilot-code-review -f review_effort=adaptive`. GitHub's refusal (a review already pending, Copilot not enabled, Adaptive not allowed) comes back as the toast. |
| Start agent review | Pick one of the agents Orca has installed (`orca agent installed`), and the deck creates a workspace called `review-<repo>-<n>`, a new branch started from the PR's branch, in that repository's Orca project, starting the agent with a review prompt. The agent reports back in that workspace; the default prompt tells it not to push, comment, approve or merge. Change the prompt under **Agent review prompt**. The repository has to be a project in Orca. |

## How it works

The plugin has two parts:

- A **worker** (a Node process that Orca starts) reads GitHub, builds one plain data object (the deck) and sends it on.
- A **frame** (the panel or the full tab) draws that object as HTML. It has no access to anything; a Copy click goes back to the worker.

```mermaid
flowchart LR
  GH["GitHub, through gh (GraphQL, read only)"] --> W["Worker: src/worker.ts"]
  W --> M["Deck model: model.ts, prs.ts, plates.ts, flow.ts, flowview.ts, dview.ts"]
  M -->|"one deck object"| F["Panel or full tab: src/deck-frame.ts"]
  F -->|"Open"| BR["Your browser"]
  F -->|"Copy"| W -->|"text"| CB["Your clipboard"]
```

GitHub is read on a timer (three minutes by default), when a setting changes, and when you press refresh.

Every read spends your GitHub GraphQL points: 5,000 an hour, shared with `gh` and everything else signed in as you. The deck keeps its reads small:

- Review-thread authors are looked up once per thread and kept, not read again on every refresh.
- A flow repository is read in full only when a cheap change check finds something new, or its last read is half an hour old.
- When less than a quarter of the hour is left, the deck stops reading until GitHub resets the hour. When GitHub refuses for its rate limit, it waits 5 minutes, doubling up to an hour. Either way, it keeps the last read on screen and says until when.

## What you need

| What | Version |
| --- | --- |
| Orca | 1.4.259 or newer (developed on 1.4.310) |
| GitHub CLI `gh` | 2.x, signed in (`gh auth status`) |

Node 22.18 or newer is only needed for the tests and the scripts. The plugin itself installs no packages.

## Install

**In Orca:** open **Settings → Plugins**, choose **Add plugin → From a Git URL…**, paste
`https://github.com/MWG-Logan/orca-flow-deck` into **Repository URL** and click **Install**.
Orca shows what the plugin can access; click **Enable plugin** to turn it on.

**From a terminal:**

```sh
orca plugin install MWG-Logan/orca-flow-deck
```

It stops to show what the plugin can access and prints the command to approve it; run that.

It asks for five things: its own storage, its own settings, reading Orca's workspace and project list (to find your repositories), and creating a workspace and starting an agent in it (only for **Start agent review**).

Open the deck from its panel in the right sidebar, or `orca plugin open mwg-logan.flow-deck`. For a full tab, open a `.flowdeck` file in Orca (`deck.flowdeck` in this repository); its text is ignored.

## Update

When a new release is out, its row under **Settings → Plugins** says *update available*: click
**Update** on it. From a terminal:

```sh
orca plugin update mwg-logan.flow-deck
```

## Settings

You can leave the first three empty: the deck fills them in from this computer on every refresh (`src/detect.ts`). A filled-in setting always wins.

| Setting | Empty means | Example |
| --- | --- | --- |
| GitHub login | The account `gh` is signed in as (`gh api user`) | `robin-example` |
| Repositories | Every local Git project in Orca whose remote (origin, then upstream) is on github.com | `example-kites/kites` |
| Flow repositories | Those projects whose checkout has `docs/agents/triage-labels.md`, the file `setup-matt-pocock-skills` writes. No other repository is guessed: reading the flow means reading every open issue | `example-kites/kites` |
| People | PRs show GitHub logins, not names | `robin-example=Robin` |
| GitHub refresh (minutes) | 3 | |
| gh command | `gh` on your `PATH` | a full path |
| orca command | `orca` on your `PATH`, for the list of installed agents | a full path |
| Agent review prompt | Review the PR, report back in the new workspace, and don't push, comment, approve or merge. `{url}`, `{repo}`, `{number}`, `{title}`, `{head}` and `{base}` are filled in | `/code-review {url}` |

The PR parts and the flow parts work on their own. With nothing set and nothing found, a source is off and is never read.

When the repositories don't fit in one GitHub search (256 characters), the deck splits them into batches and runs one search per batch.

## The Pocock flow reader

`src/flow.ts` reads one repository's flow and works out something GitHub cannot show during a release. A ticket's PR merges into the spec's integration branch, but "Closes #n" only fires when the code reaches the default branch. So the ticket stays open, and everything it blocks still looks blocked. The reader counts a ticket as **landed** once a merged PR is linked to it, and a landed blocker no longer blocks.

| Status | Means |
| --- | --- |
| done | Closed |
| landed | Still open, but a merged PR carries it; for a spec inside a spec, all its tickets have settled. Close it |
| in-pr | An open PR carries it |
| blocked | A blocker has neither closed nor landed |
| triage | Nothing in the way, but labelled needs-triage or needs-info, or not triaged at all |
| frontier | Can start now (its triage label says agent or human) |

A PR is linked to a ticket by one of these:

- GitHub's closing references
- "Closes/Fixes/Resolves #n" in its body
- a `<type>/<n>-` branch name
- a `(#n)` at the end of its title

An open integration or release PR (one that closes a spec, or that other PRs merge into) lists every ticket it will close, but carries none of them yet. So it does not count until it merges. Label names come from the repo's `docs/agents/triage-labels.md`, as `setup-matt-pocock-skills` writes it; the canonical names are used where it maps none.

Try it against a repository:

```sh
node scripts/flow.ts owner/name           # a plain report
node scripts/flow.ts owner/name --json    # the whole model
node scripts/render-flow.ts owner/name    # the deck's pages as HTML in render/
```

## What it can and cannot do to your repositories

- **It changes them in one way, when you press it:** **Request Copilot review (Adaptive)** asks GitHub for a Copilot review of that PR. No code in the plugin merges, pushes, comments, approves or edits an issue, and every other GitHub call is a GraphQL query.
- **Start agent review creates an Orca workspace** (a new branch and worktree started from the PR's branch) and starts the agent you pick there. What the agent does next is up to its prompt.
- **It reads Orca's project list** and runs `git config` in each local project to find its GitHub remote.
- **It writes to two places on your computer:** Orca's storage for this plugin, and your clipboard when you press Copy.
- **It runs as you.** Orca calls this kind of plugin a trusted worker: it is not sandboxed, and can read what you can read. It uses the sign-in `gh` already has and never reads or stores a token. Read `src/worker.ts` before you approve it.

## Known limits

- It shows one GitHub user's PRs: up to 60 open ones, in the repositories you list.
- The flow reader reads up to 1,000 open issues, 100 sub-issues per spec (a spec with more says so), 20 blockers per ticket, and the 100 most recently updated merged PRs. A ticket whose PR merged before those 100 shows as not landed.
- Landed does not look at which branch the PR merged into, and a ticket reopened after its PR merged still shows as landed.
- Times are local to the computer Orca runs on.

## What was tested

On Windows 11 with Orca 1.4.310 and Node 22.23:

- The tests, the typecheck and `orca plugin check`.
- The deck model and pages against live GitHub: open PRs and stacks from two repositories, and the flow of one that runs it.
- Loading in Orca up to the approval prompt, which lists only its own storage and settings.

Not tested yet:

- This build running in Orca after approval: the panel, the buttons and the timer.
- The review actions against live GitHub and Orca (covered by tests with stand-ins for gh and Orca).
- macOS and Linux since the fork.

## Working on it

```sh
orca plugin types .        # writes .orca/types, which the typecheck needs
npm install                # typescript and Node's types, for the typecheck only
npm run typecheck
orca plugin test .
orca plugin check .
```

To run your working copy in Orca, `orca plugin dev load .` (it prints an approval command the first time).

| File | What it does |
| --- | --- |
| `orca-plugin.json` | The manifest: settings and the access it asks for |
| `src/worker.ts` | Settings, the timer, reading GitHub, and the Copy action |
| `src/budget.ts`, `threads.ts` | When the deck pauses to spare your GitHub points, and the review-thread authors it keeps |
| `src/detect.ts` | What an empty setting stands for: gh's login, and repositories from Orca's projects |
| `src/model.ts`, `prs.ts`, `plates.ts`, `events.ts`, `store.ts` | GitHub's answer to PRs, plates, the changes between reads, and what is stored |
| `src/flow.ts`, `scripts/flow.ts` | The Pocock flow from GitHub, and a script that prints it for one repository |
| `src/flowview.ts`, `scripts/render-flow.ts` | The flow as plates, pages and Your move, and a script that draws it from live repositories |
| `src/yourmove.ts`, `ladder.ts`, `activity.ts`, `dview.ts` | What each part of the page shows |
| `src/d-html.ts`, `d-css.ts` | Drawing |
| `src/deck-frame.ts` | The page's clicks and keys |
| `src/fixtures/` | The made-up kite shop the tests run on |

## License

MIT. See [LICENSE](LICENSE).
