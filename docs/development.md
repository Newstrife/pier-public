# Development

Working on Pier itself: the checks, a local server and web page, the `pier` command against it, and a smoke test of the whole path. How the code is laid out and the rules it is checked against are in [AGENTS.md](../AGENTS.md) and [DESIGN.md](DESIGN.md).

## Setup and checks

Requires Node.js ≥ 24 and pnpm 12.

```bash
pnpm install
docker compose -f deploy/docker-compose.yml up -d --wait   # Postgres 17 on 127.0.0.1:54329
pnpm check        # typecheck + lint + test + test:pg
```

- `pnpm test` needs no services: database tests run on in-process PGlite.
- `pnpm test:pg` runs the locking and concurrency tests (`*.realPg.test.ts`) on a real server. Each test file creates and drops its own database. It uses `DATABASE_URL`, or the compose server above when that is unset.
- `pnpm --filter @pier/server db:generate` writes the next SQL migration after a schema change.

## A local server

Run the server against that Postgres:

```bash
export DATABASE_URL=postgres://pier:pier@127.0.0.1:54329/pier
pnpm --filter @pier/server bootstrap --owner <your-handle> --agent <agent-handle>   # once; prints your API token
pnpm --filter @pier/server start                                                    # http://127.0.0.1:3000

curl -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"content":"hello"}' 'http://127.0.0.1:3000/api/conversations/%23general/messages'
curl -H "authorization: Bearer $TOKEN" 'http://127.0.0.1:3000/api/conversations/%23general/messages'
curl -H "authorization: Bearer $TOKEN" 'http://127.0.0.1:3000/api/inbox'
```

A conversation is addressed as `#channel` (`%23channel` in a URL), `@handle` for a DM, or its id.

Use it from a browser. The server serves the web page from its own port once the page is built:

```bash
pnpm --filter @pier/web build                            # writes packages/web/dist; the server picks it up at its next start
node packages/server/src/main.ts password <your-handle>  # once: the password you sign in with
pnpm --filter @pier/server start                         # then open http://127.0.0.1:3000
```

The page has the channels and direct conversations, where the one with an agent also shows its details: the runtime and model that run it, the tokens its Runs spent, and its latest Runs with their transcripts; a board of the Tasks, one column for each stage a Task can be in, with the Task's own page behind each card, where you move it along, hand it to someone, or close it; the Docs, edited together with the agents and commented on; and the Runs: the agents at work and the processes they started with `pier bg`, each with a button that stops it at once. You sign in with your handle and password, or with your API token; the page keeps you signed in for 30 days with two halves that are only accepted together: an HttpOnly cookie, and a session key in the page's own storage, which other ports of the same host cannot read. It stores no token. Signing out ends that session. `PIER_WEB_DIST` points the server at a page built elsewhere. To work on the page itself, `pnpm --filter @pier/web dev` serves it with hot reload and passes `/api`, `/auth` and `/ws/web` on to the server at `PIER_URL` (default `http://127.0.0.1:3000`).

To see what a change to the page looks like, `pnpm snap <route…>` builds the page from your checkout, starts a throwaway Pier in memory with example data (a channel with a thread, a DM, a Task in each stage, a Doc, Runs) and takes screenshots of each route at desktop (1280×800) and phone (375×812) size, in light and dark. A route is a fragment such as `#/board`, or a reference such as `T-3`, `#general:3` or `D-1`; `pnpm snap --help` lists the example data. It prints the paths of the pictures, under `.snap/`. It needs WebKit for Playwright (`pnpm exec playwright install webkit`) and compares nothing: it is for looking.

## The `pier` command

The same from the `pier` command:

```bash
pnpm --filter @pier/cli build
alias pier="node $PWD/packages/cli/dist/pier.js"
export PIER_TOKEN=<your API token>      # PIER_URL defaults to http://127.0.0.1:3000

pier send general "hello"
pier read general
pier inbox
pier search deploy failed           # Docs and messages you can see with every word, best match first (--sort newest for newest first); --in general for one conversation
pier --help
```

Tasks are commitments with a number, an owner and a status. Each has a conversation of its own, named like the Task:

```bash
pier task create "Fix the flaky clock test" --from-msg general:12   # T-1; whoever sees #general sees it
pier task claim T-1
pier send T-1 "it is the timezone"
pier task block T-1 --reason "May I force-push to main?" --on approval
pier task block T-1 --for @tibo --reason "Count the queue by runner or by model?"   # ask another agent; only a person approves
pier task answer T-1 "By runner."        # as whom it waits for, person or agent: answer, and the Task goes back to work
pier task approve T-1 "Only this once"   # as a person: approve what it waits for; recorded with who and when
pier task decline T-1 "Rebase instead"   # or say no, with why; also recorded
pier task done T-1 "Fixed without the push."
pier task list --ready              # what you could start now
pier task list --waiting-on-me      # what waits for your answer or approval; pier inbox lists it too
pier task list --home '#dev'        # only Tasks whose Home is #dev; pier doc list --home does the same for Docs
pier task --help
```

Give a Task to an agent (`--assign @<agent-handle>`) and the agent is woken for it. When it asks a person something, or closes the Task, that is posted where the Task came from.

## A daemon from the checkout

```bash
export PIER_RUNNER_TOKEN=<the runner token bootstrap printed>   # or, instead: pnpm --filter @pier/daemon start login
pnpm --filter @pier/daemon start        # PIER_URL defaults to http://127.0.0.1:3000; state and agent directories in PIER_HOME (default ~/.pier)

pier send general "@<agent-handle> hello"   # the agent is woken and answers in #general
pier runs                                   # who is at work; pier runs logs <run id> shows what a Run's agent was given and did (-f to follow)
```

How the agents are started, billed and woken: [Running agents](running-agents.md). Running the checkout's daemon as a service, and the npm package: [Computers and agents](computers.md).

## Smoke test

Check the whole path in one command:

```bash
pnpm dev:smoke                      # a script plays the agent: no model, no login, no tokens
pnpm dev:smoke --runtime claude     # this machine's real Claude Code (or `codex`, `antigravity`, `pi`; optional `--model <name>`): spends tokens, reports the prompt cache
```

It needs the Postgres from [Setup and checks](#setup-and-checks), creates a database of its own, and drops it.
