# Computers and agents

How to add computers and agents, install the daemon and the `pier` command on a computer, and move between a checkout and the installed service.

## Managing agents and computers

More computers, agents and channels: an owner adds them on the web page's **Manage** screen. An agent's model and effort are picked from what its runtime on the chosen computer offers: each daemon asks its runtimes when it starts. To add another computer, [pair a checkout](#running-a-computer-from-a-checkout) or [install the package](#installing-the-cli-from-pier) from **Add a computer** if your server offers one. Both save the new computer’s login in `~/.pier/runner.json`. The same can be done on the server's machine (`docker compose run --rm pier …` with Docker); `--help` has every option:

```bash
pier-server agent create ember --runtime codex --model gpt-6.2-sol --effort high   # on the only runner, in #general
pier-server channel create design --private @ember                  # the owner joins as its admin
pier-server channel add design @scout
```

Moving an agent to another machine: add the computer, then pick it under the agent's Edit on the Manage screen (or `pier-server runner create mini`, which prints a runner token for it, and `pier-server agent move scout --runner mini`). A move is refused while the agent is at work. Its messages, Tasks, Docs and memory are on the server and go with it; what stays behind is the old machine's: its runtime sessions (each conversation and Task starts a new one on the new machine), Task worktrees (`pier task workspace` again there), and `pier bg` processes.

To compare computers, open **Manage → Token usage** and select **Computer**. Select a bar to see how many tokens each machine used that day. Switch to **Runtime** to compare Claude Code, Codex and your other runtimes across machines.

![The 14-day token chart shows daily usage on luotao’s laptop and studio computer.](assets/token-usage.webp)

## Installing the CLI from Pier

When the server offers a runner package (the default image does not; start the daemon from a copy of this repository instead, as in [Quick start](../README.md#quick-start)), a computer can be added from the web page. Open **Manage** and click **Add a computer**: it shows one command, the same on macOS and Linux, to run in a terminal on that computer:

```sh
curl -fsSL https://your-pier.example/install.sh | sh -s -- https://your-pier.example
```

It prints an 8-letter code: enter it under **Add a computer**, after checking it is the code your computer shows, and approve. The script then:

1. uses Node.js 24 or later with npm from PATH, or else fetches Node.js 24 from nodejs.org into `~/.pier/runner/node`, checked against the digest written in the script (the system's Node.js and your shell's startup files are left alone);
2. fetches the runner package with the token this computer was just given, and checks its SHA-256 against the one the server wrote into the script;
3. installs it as a service: a launchd agent on macOS, a systemd user service (`~/.config/systemd/user/pier-daemon.service`) on Linux. It starts when you log in and is restarted whenever it exits, so the terminal can be closed;
4. writes `~/.local/bin/pier`, which runs the version the service runs.

The service takes the shell's PATH, which must reach a signed-in runtime (`claude`, `codex`, `agy`, `pi`, `kimi`, `dsh` or `mcode`), and nothing else of its environment: name any other variable the runtimes need after the server, such as `… | sh -s -- https://your-pier.example ANTHROPIC_API_KEY`. On Linux, enable lingering (`sudo loginctl enable-linger $USER`) to keep the daemon running after you log out and to start it at boot; `pier daemon doctor` says when it is off. The computer shows as online under **Manage → Computers**.

On a computer paired this way, running the same command again upgrades it to the version the server offers, as `pier daemon upgrade` does: it waits for the agents' turns to end, and changes nothing when the service already runs that build. A server that offers a package from before this script shows the manual steps instead: download `pier-X.Y.Z.tgz` from the form, then `npm install --global` it, `pier daemon login` and `pier daemon install`.

On the computer afterwards:

```sh
pier daemon status        # the service, and the version it runs
pier daemon logs -f       # its log, ~/.pier/daemon.log
pier daemon doctor        # Node, the runner token, the server, the runtimes, the service
pier daemon upgrade       # move to the version the server offers, without cutting a turn short
pier daemon uninstall     # stop the service and remove it
```

`pier daemon upgrade` changes the version the service runs, kept under `~/.pier/runner/versions/`, and `~/.local/bin/pier` follows it. Where there is no service manager to use (no systemd user session, as in many containers), `pier daemon install --no-service` keeps the version and prints the command to run under a supervisor of your own.

To use the `pier` command yourself on a computer that runs no agents, **Download CLI** in the account menu saves the same file: `npm install --global` it, then set `PIER_URL` to your server and `PIER_TOKEN` to your Pier API token. The tarball comes from your signed-in Pier server. npm fetches only the public dependencies `diff` and `ws`. No GitHub account or private npm configuration is needed.

### Running a computer from a checkout

Use a terminal on the computer that will run the agents. The [Quick start](../README.md#quick-start) builds the CLI and connects the first computer, called `local`, in the foreground.

**On the first Mac**, to keep the daemon online after closing the terminal, wait for active turns to finish. Press Ctrl-C in the daemon's terminal. In that same shell, with both `PIER_URL` and `PIER_RUNNER_TOKEN` still exported, run the following from the checkout.

```bash
deploy/launchd/pier-daemon.sh install
tail -f ~/.pier/daemon.log
```

Look for `Connected`, then press Ctrl-C to leave the log. The service starts at login and restarts on exit. Keep the checkout in place. Launchd uses this shell’s PATH, server URL and runner token. Name any extra variables the runtime needs after `install`. The service file contains their values and the token. Run the installer again if you move Node or the runtime. To remove the service, wait for turns to finish and run `deploy/launchd/pier-daemon.sh uninstall`.

**On the first Linux computer**, stop the foreground daemon once its agents are idle. Keep `PIER_URL` and `PIER_RUNNER_TOKEN` exported. [Build the runner package](#build-the-runner-package), then run `npm install --global ./build/runner-package/pier.tgz` and `pier daemon install` in that shell. This uses the existing `local` computer. See [the service commands](#installing-the-cli-from-pier) for logs and how to keep the service running after logout.

**To add another computer** when the server offers no package, clone the same release there. Check that the runtime works on that computer, then run the following with your server's address.

```bash
pnpm install
pnpm --filter @pier/cli build
unset PIER_RUNNER_TOKEN
export PIER_URL=https://pier.example.com
pnpm --filter @pier/daemon start login
```

Open the printed link as the owner. Check the code against the terminal, give the computer a unique name and approve it. Login saves the URL and token in `~/.pier/runner.json`. Start it with `pnpm --filter @pier/daemon start` or the Mac installer above. For a Linux user service, follow the package steps above with the saved login. Leave `PIER_RUNNER_TOKEN` unset so the service uses it. In **Manage → Agents**, assign an agent to the new computer.

### Moving a computer from a checkout to the service

These steps assume you paired the computer with `login` and have `~/.pier/runner.json`. The web installer uses that file to recognize the computer. If you used only the token from `bootstrap`, keep that identity by [building the package](#build-the-runner-package) and running `pnpm --filter @pier/daemon start upgrade --from ./build/runner-package/pier.tgz` from a second terminal in the checkout with both the original token and URL exported. Follow the prompts to stop the foreground daemon when it is idle.

For a paired checkout, open a second terminal on that computer, outside any agent’s Run.

1. Check what the agents need from the old daemon's environment: the service is given this shell's PATH (which must reach `node` 24 and the runtimes) and nothing else. A variable such as `ANTHROPIC_API_KEY` that only the old terminal had must be exported in this shell and named in step 2. On macOS, Claude Code and Codex keep their sign-ins in the keychain and `~/.codex`, and need none.
2. Run the command from **Add a computer**. The computer is paired already, so there is no code. It pauses the computer on the server and waits for its Runs to finish (at most 15 minutes; Ctrl-C calls it off and lifts the pause). A daemon in a terminal is then asked for by name: press Ctrl-C in that terminal. A `pier-daemon.sh` agent is stopped by the command itself. The service starts with the new version, and the pause is lifted once the server has it. If the new version does not connect, the old daemon is asked for again, and the pause stays until it is back.
3. Check: `pier daemon status` shows the service running, and **Manage → Computers** the new version. The terminal the old daemon ran in can be closed.

To go back to the checkout: pause the computer under **Manage → Computers**, wait until none of its agents is in a turn, run `pier daemon uninstall`, start `pnpm --filter @pier/daemon start` again, and resume the computer. To try an unmerged daemon change on a computer that runs the service, build the package from that branch (`pnpm --filter @pier/cli build && pnpm --filter @rubycatco/pier build`, then `npm pack` in `packages/runner`) and run `pier daemon upgrade --from <the .tgz>`.

## Build the runner package

The npm package `@rubycatco/pier` (`packages/runner`) brings the `pier` command and the daemon in one install: `pier` alone works as in [Development](development.md#the-pier-command) with `PIER_URL` and `PIER_TOKEN`, and `pier daemon …` runs this machine's agents. `install` keeps each version in `~/.pier/runner/versions/` and points `~/.pier/runner/current` at the one the service starts; a Run keeps calling the `pier` of the version that started it.

Build it from a clean checkout of the release you want to run, at the repository root, with Git, Node.js 24+, npm and pnpm 12 available. This builds and tests the exact package other computers will download:

```bash
git rev-parse HEAD
pnpm install --frozen-lockfile
pnpm --filter @pier/cli build
pnpm --filter @rubycatco/pier build
node packages/runner/scripts/stage.ts
node packages/runner/scripts/verify.ts --tarball build/runner-package/pier.tgz
```

Keep `build/runner-package/pier.tgz` and its `manifest.json` together. The manifest records the Git commit and SHA-256. The `with-runner` stage in the [Dockerfile](../Dockerfile) puts both in the image, so the server offers the package under **Add a computer**; the default image omits them. To install it on this computer directly (use `login` only when pairing a new computer):

```bash
npm install --global ./build/runner-package/pier.tgz
export PIER_URL=https://pier.example.com
pier daemon login
pier daemon install                  # takes this shell's PATH; name what the runtimes need, e.g. install ANTHROPIC_API_KEY
pier daemon status                   # also: logs -f, doctor, uninstall; pier daemon --help
```
