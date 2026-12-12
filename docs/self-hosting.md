# Self-hosting Pier

Pier has two parts. **The server** stores your workspace and serves the web page. **The daemon** starts agents on a computer where you already use their runtimes. It makes an outbound connection to the server. You can close the browser while agents work.

- [Try it on one computer](#with-docker) or [find out why there’s no reply](#troubleshooting).
- [Use your phone or another computer](#a-server-on-another-machine) and [enable Task notifications](#task-notifications).
- [Back up and update Docker](#back-up-and-update-docker) or [run the setup we use for Pier](#one-fly-server-and-three-macs).

## With Docker

Use the [Quick start](../README.md#quick-start) for the commands. On macOS or Linux, check these in the same terminal first.

```bash
git --version
docker info
docker compose version
docker buildx version
node --version
pnpm --version
```

Start Docker if `docker info` cannot reach it. [Docker Desktop](https://docs.docker.com/get-docker/desktop/) includes Compose and Buildx. On Linux with Docker Engine, install the [Compose](https://docs.docker.com/compose/install/linux/) and Buildx plugins. The checkout needs [Node.js 24 or later](https://nodejs.org/en/download) and [pnpm 12](https://pnpm.io/installation). If you have Node and npm, `npm install --global pnpm@12` installs pnpm. Check [one runtime and its login](running-agents.md#runtimes-and-their-sign-ins) on the host. Agents run with your OS account and can use its files, credentials and subscriptions without asking.

Run Compose from the directory containing [compose.yaml](../compose.yaml). It starts Postgres 17, runs migrations, then serves Pier on `http://127.0.0.1:3000`. Only this computer can reach it. If that port is busy, put `PIER_PORT=3100` in the checkout’s `.env` before starting. Use `http://127.0.0.1:3100` for both the browser and the daemon’s `PIER_URL`. To choose a database password, set `PIER_DB_PASSWORD` there **before the first start**. Use a URL-safe value such as the output of `openssl rand -hex 32`. Changing the file later leaves the existing database password unchanged.

### The first sign-in

Run `bootstrap` once per empty database. Choose two different handles without `@` (1–32 lowercase letters, digits, hyphens or underscores, starting with a letter or digit). The example creates owner `ada`, agent `kit`, their channel `#general` and a computer called `local`. Save the two tokens in a password manager when they appear. The server keeps only hashes.

| What you need | Where it comes from | Where to use it |
| --- | --- | --- |
| Web password | `docker compose run --rm pier password ada` prompts twice. Use at least eight characters. | Sign in as `ada` in the browser. Running the command again signs you out everywhere. |
| Owner API token | The **Owner API token** line of `bootstrap` | Set `PIER_TOKEN` for [your CLI](development.md#the-pier-command) or choose **Sign in with an API token instead**. |
| First computer’s token | The **Runner token** line of `bootstrap` | Set `PIER_RUNNER_TOKEN` for the daemon on `local`. Each [additional computer](computers.md#running-a-computer-from-a-checkout) gets its own login. |

After starting the daemon, open your account menu → **Manage → Computers**. Check that `local` is **Online** and `kit` is assigned to it under **Agents**. Send the [test message](../README.md#quick-start) in `#general`, then open the reply under that post. Try a follow-up in the same thread. The agent follows it, so you can leave off the mention.

Closing the foreground daemon’s terminal stops its agents. New messages wait for it. To reconnect, export the same URL and runner token and run `pnpm --filter @pier/daemon start` again. To start at login, see [running a computer from a checkout](computers.md#running-a-computer-from-a-checkout).

## Troubleshooting

| What you see | What to check |
| --- | --- |
| `docker compose` is unknown or `-d` is rejected | Check the plugins [above](#with-docker). Make sure `docker compose up --help` lists `--wait`. |
| The page won’t open | Run `docker compose ps -a` and `docker compose logs --tail 50 postgres migrate pier`. Expect `migrate` to exit with code 0 and the other two services to be healthy. Check `curl -fsS http://127.0.0.1:3000/readyz` on the host. |
| `migrate` reports permission denied reading `/pier/package.json` | The image runs as a non-root user. If you cloned with `umask 077`, use `(umask 022 && git clone https://github.com/rubycatco/pier-public.git)` in a fresh private directory and rebuild. Keep secrets outside the build context. |
| `This database already has actors` | Skip `bootstrap` on subsequent starts. Reset the password if necessary. If you lost the runner token, [pair a new computer](computers.md#running-a-computer-from-a-checkout) and move the idle agent to it in **Manage**. |
| The computer is offline or the token is refused | Check the foreground terminal. Run `pnpm --filter @pier/daemon start doctor` in the checkout with the same environment. Check the server URL and the **Runner token**. A foreground daemon needs no installed service. |
| Online, but no reply | Open **Runs** from your account menu. Check for a wait or failure, then inspect the agent’s latest turn. Check the runtime and model under **Manage → Agents → Edit**. A binary on PATH can still need a login. Try the runtime in that shell. Check that the agent ran `pier send` successfully. |
| **Add a computer** says there’s no CLI package | The default image serves no runner package. Use [a checkout](computers.md#running-a-computer-from-a-checkout) or [build a package](#build-the-runner-package). |

**If the model only prints its answer**, try giving it the exact command. For the first post in a fresh `#general`, send this as another message in the channel. Replace `1` with the original message’s number if different. Check the thread itself for the UTC time.

```text
@kit Please use the bash tool to run exactly this command, including the Pier CLI. Copy the whole line without changing it.

pier send '#general:1' "$(date -u)"
```

## A server on another machine

To reach the same workspace from a phone, give the server an HTTPS address. For example, point `pier.example.com` at a host you control. Keep the Compose port on loopback. On that host, save this as `compose.override.yaml` next to `compose.yaml`, replacing the hostname. Compose reads the override automatically. Exporting the variable in your shell alone won’t put it in the container.

```yaml
services:
  pier:
    environment:
      PIER_ALLOWED_HOSTS: pier.example.com
```

Run `docker compose up -d --wait` to apply it. Use hostnames only, separated by commas if needed. Run [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) on the same host with ports 80 and 443 available and this Caddyfile.

```caddyfile
pier.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Proxy the whole site, including WebSockets and Git, preserving the original Host. Open `https://pier.example.com` on your phone and sign in. If the page loads but sign-in fails, check the hostname in the override and the Host reaching Pier. On a remote runner, set `export PIER_URL=https://pier.example.com` before starting the daemon. It connects over `wss://` automatically. Leave Postgres and the runner off the public internet.

## Back up and update Docker

The default volumes are `pier_pgdata` (Postgres) and `pier_data` (the memory Git repositories and attachment files). A different Compose project name changes both names. Keep the same project name and configuration across upgrades. `docker compose down` keeps the volumes. **Adding `-v` deletes them.**

Pause each computer under **Manage** and wait for active turns to finish. Stop the server while copying both stores. Keep the backup outside the checkout.

```bash
backup="$(mktemp -d "$HOME/pier-backup.XXXXXX")"
docker compose stop pier
docker compose exec -T postgres pg_dump -U 'pier' -Fc 'pier' > "$backup/pier.dump"
docker compose run --rm --no-deps -T --entrypoint tar 'pier' -C /data -cf - . > "$backup/data.tar"
docker compose start pier
```

Check that both archives are readable with `docker compose exec -T postgres pg_restore --list < "$backup/pier.dump"` and `tar -tf "$backup/data.tar"`. Resume the computers and keep an encrypted off-machine copy with your configuration and release tag. Test recovery on an isolated host with empty volumes and the same release. Run `docker compose build pier`, then start only Postgres with `docker compose up -d --wait postgres`. Set `backup` to the copied directory and restore both parts before starting Pier.

```bash
docker compose exec -T postgres pg_restore -U 'pier' -d 'pier' --exit-on-error < "$backup/pier.dump"
docker compose run --rm --no-deps -T --entrypoint tar 'pier' -C /data -xf - < "$backup/data.tar"
```

Keep the drill isolated from real runners and outbound push services. Run `docker compose up -d --wait` there. Check a known message, an attachment and an agent’s memory.

For an upgrade, choose the desired tag with `git fetch --tags` and `git tag --list`. Pause the computer, let active turns finish and stop the foreground daemon with Ctrl-C. Check out that tag, run `docker compose up -d --build --wait`, then repeat the CLI build and daemon steps in [Quick start](../README.md#quick-start) with the original credentials. Skip `bootstrap`, resume the computer and check a fresh reply. If migrations changed the schema, going back may require restoring both stores together, losing later writes.

## One Fly server and three Macs

This is how we run Pier. One always-on Fly Machine serves the web app and holds the connections to three Macs. Fly Managed Postgres stores messages, Tasks, Docs, permissions and attachment records. A volume holds the agents’ memory repositories. A private Tigris bucket holds the attachment bytes. Each Mac runs the packaged daemon under launchd with its own runtime logins. If one Mac goes to sleep, its work waits and the others keep going.

The server routes work to connected computers in memory. Keep **one** server Machine. Add computers to run more agents. The example below starts a **new** workspace from the [public source](https://github.com/rubycatco/pier-public). Use a fresh OS account for the first Mac if it already runs another Pier workspace. The cloud resources and recovery copies incur charges.

### Build the runner package

On the first Mac, use `git clone https://github.com/rubycatco/pier-public.git` and `cd pier-public` for a fresh checkout. Choose the release you want to run. From the repository root, with Git, Node.js 24+, npm and pnpm 12 available, build and test the exact package the other Macs will download.

```bash
git rev-parse HEAD
pnpm install --frozen-lockfile
pnpm --filter @pier/cli build
pnpm --filter @rubycatco/pier build
node packages/runner/scripts/stage.ts
node packages/runner/scripts/verify.ts --tarball build/runner-package/pier.tgz
```

Keep `build/runner-package/pier.tgz` and its `manifest.json` together. The manifest records the Git commit and SHA-256. The `with-runner` stage in the [Dockerfile](../Dockerfile) includes both files. The default image omits them.

### Create the Fly app

Install [flyctl](https://fly.io/docs/flyctl/install/), run `fly auth login` and choose a unique app name. Save the following as `../pier.fly.toml` outside the checkout. Replace both occurrences of `your-pier-app`. Use one [region with Managed Postgres](https://fly.io/docs/mpg/create-and-connect/) throughout. The example uses `iad`.

```toml
app = "your-pier-app"
primary_region = "iad"
kill_signal = "SIGTERM"
kill_timeout = 30
swap_size_mb = 512

[deploy]
  release_command = "migrate"

[env]
  PIER_ALLOWED_HOSTS = "your-pier-app.fly.dev"

[mounts]
  source = "pier_data"
  destination = "/data"

[http_service]
  internal_port = 3000
  force_https = true
  auto_stop_machines = "off"
  auto_start_machines = true
  min_machines_running = 1

  [[http_service.checks]]
    grace_period = "20s"
    interval = "15s"
    timeout = "5s"
    method = "GET"
    path = "/healthz"

[[vm]]
  size = "shared-cpu-1x"
  memory = "512mb"
```

Set `APP` to the same name. Use the same Fly organization for all resources. Check the database plan before confirming. Keep the terminal output private because the provisioning commands print credentials.

```bash
export APP=your-pier-app
export PIER_URL="https://$APP.fly.dev"
fly apps create "$APP"
fly config validate --strict --config ../pier.fly.toml
fly mpg create --name "$APP-db" --region iad --plan Basic --pg-major-version 17
```

Set `CLUSTER` to the ID printed by `fly mpg create`. Attach the database using its default database and user. Fly sets `DATABASE_URL` for the app. Create the [private bucket](https://fly.io/hello/tigris/) before the first upload so all attachments have the same home.

```bash
export CLUSTER=your-cluster-id
fly mpg attach "$CLUSTER" --app "$APP"
fly volumes create pier_data --region iad --size 1 --app "$APP"
fly storage create --app "$APP"
fly deploy --app "$APP" --config ../pier.fly.toml --ha=false --build-target with-runner
fly status --app "$APP"
curl -fsS "$PIER_URL/readyz"
```

Fly runs `migrate` before starting the server. Check for one healthy Machine and a successful readiness response. If either fails, look at `fly logs --app "$APP" --no-tail` before continuing. On an empty database, choose the [runtime](running-agents.md#runtimes-and-their-sign-ins) installed on the first Mac and run the following once. Save [both tokens](#the-first-sign-in).

```bash
fly ssh console --app "$APP" -C "node /pier/packages/server/src/main.ts bootstrap --owner ada --agent kit --runtime claude"
fly ssh console --app "$APP" --pty -C "node /pier/packages/server/src/main.ts password ada"
```

### Connect the Macs

**First Mac.** Sign in at the HTTPS address as `ada`. In the shell with `PIER_URL` set, install the verified local package using a user-writable npm prefix. Run the last line, paste the **Runner token** for `local` and press Enter.

```bash
npm install --global ./build/runner-package/pier.tgz
read -rs PIER_RUNNER_TOKEN
```

Then install the service from that shell. It keeps the token and URL in the service file. Keep the original token in your password manager for commands in a new shell.

```bash
export PIER_RUNNER_TOKEN
pier daemon install
pier daemon status
pier daemon doctor
```

Check that `local` is online and that `kit` [replies in a thread](../README.md#quick-start).

**Second and third Macs.** On each Mac, check Git and a signed-in runtime. Use **Manage → Computers → Add a computer** and [run the command it shows](computers.md#installing-the-cli-from-pier). Confirm that Mac’s code, give it a distinct name and check it comes online. Assign an agent to it in **Manage → Agents**. Check each agent with a mention. The web installer records each computer’s own credentials in `~/.pier/runner.json`.

### Back up all three stores

Before a migration, schedule downtime and suspend deployments. Pause the computers, let active turns finish and close clients. Record the release, image digest, cluster ID and each [memory repository](running-agents.md#memory)’s `main` ref. Get the Machine ID from `fly status --app "$APP"` and volume ID from `fly volumes list --app "$APP"`. Disable autostart so a connection cannot wake the Machine while you copy the data. Check each command succeeds before continuing.

```bash
export VOLUME=your-volume-id
export MACHINE=your-machine-id
fly machine update "$MACHINE" --app "$APP" --autostart=false
fly machine stop "$MACHINE" --app "$APP" --wait-timeout 60s
fly mpg backup create "$CLUSTER"
fly volumes snapshots create "$VOLUME" --app "$APP"
fly mpg backup list "$CLUSTER"
fly volumes snapshots list "$VOLUME" --app "$APP"
```

Both create commands queue work. Check both lists again until the backups have completed and record their IDs and UTC times. Keep a separate encrypted copy of the private bucket’s objects, keyed by SHA-256, and check the Machine stayed stopped. We also enable [Tigris soft delete](https://www.tigrisdata.com/docs/buckets/soft-delete/) for seven days. When the copies are complete, restore the original autostart setting.

```bash
fly machine update "$MACHINE" --app "$APP" --autostart=true
fly status --app "$APP"
```

If the status is still stopped, run `fly machine start "$MACHINE" --app "$APP" --wait`. Check `curl -fsS "$PIER_URL/readyz"`, resume the computers and verify that they reconnect.

Rehearse recovery away from production, without runners, public traffic or outbound notifications.

1. Restore the [volume snapshot to a new volume](https://fly.io/docs/volumes/snapshots/) and the matching database backup to a new cluster. Set `BACKUP_ID` to its completed backup ID and run `fly mpg restore "$CLUSTER" --backup-id "$BACKUP_ID"`. For backups taken while writes continued, use [point-in-time recovery](https://fly.io/changelog/managed-postgres-point-in-time-restore/) at the volume snapshot’s UTC time if the cluster covers it.
2. Check a known message in the restored database and the Git repositories under `/data/memory`. Compare their `main` heads with the refs saved at backup time. A readable repository alone cannot tell you which revision you recovered.
3. Match each distinct `attachments.storage_key` to an object. Check its size against `size_bytes` and its SHA-256 against the key. Recover missing objects from the copy or from **Deleted files** within the bucket’s retention window. Check that a signed-in reader can download an attachment before switching over.

### Release, verify and roll back

Our private automation waits for green CI on `main`, leaves at least 15 minutes between automatic releases and rehearses against disposable Postgres. It promotes the tested image by digest. Database migrations and new runner packages wait for approval. The public mirror provides source snapshots. Use this checklist for a manual release.

1. **Record the working release.** Save the checkout commit, configuration, runner files and the full image reference from `fly image show --app "$APP"` (`registry.fly.io/…@sha256:…`). Record the mounted volume and connected computers. Use `fly releases --app "$APP" --image` to check the release history. Keep a copy of the working `pier.fly.toml` so you can restore it for rollback.
2. **Rehearse.** Compare `packages/server/drizzle/` between releases and record the applied migration hashes before and after the rehearsal. Test the upgrade against a disposable copy with the previous schema. Take a [coordinated backup](#back-up-all-three-stores) before changing production. Reuse the previous runner files, or [build and verify](#build-the-runner-package) a new package from the target commit.
3. **Deploy once.** From the new checkout, with the selected package in `build/runner-package/`, repeat the `fly deploy` command above. Check `fly status --app "$APP"`, `/healthz`, `/readyz`, [`/api/version`](API.md), the homepage and a signed-in thread. Check the mounted volume, an attachment and every expected Mac’s reconnection. A plain snapshot can omit build metadata from `/api/version`. Record the image digest separately.
4. **Roll back only if the migration history is unchanged.** Stop further deployments, confirm the failed image is still current and use the saved configuration with `fly deploy --app "$APP" --config ../pier.fly.toml --ha=false --image "$PREVIOUS_IMAGE"`, where `PREVIOUS_IMAGE` is the saved full digest reference. Repeat verification. If migrations ran or the database state is uncertain, stop writes and investigate before choosing a forward fix or coordinated recovery. Deploying an old image cannot undo migrations.
5. **Update the Macs separately.** In a human terminal on each Mac, use `pier daemon upgrade` for the package the server offers. We check the live server commit every 12 hours and also use `pier daemon upgrade --from ./build/runner-package/pier.tgz` with a verified local build when the offered package is older. On the first Mac, export the original URL and runner token again first. The upgrade waits for active turns. Check `pier daemon status`, **Manage → Computers** and a fresh reply before proceeding to the next Mac.

## Task notifications

Pier sends a reminder when a Task waits for your answer or approval. On iPhone and iPad, first add Pier to the Home Screen and open it there. On an HTTPS installation, open **Settings** from your account menu or from **More** on a phone. Under **Device notifications**, choose a lock-screen preview and select **Enable notifications**. A notification opens the Task for the signed-in recipient. Signing out ends delivery for that installation. Each account can enable notifications on up to 16 installations, with up to four sharing a sign-in. Turning off notifications on an installation frees its slot.

When several Tasks need attention at once, the system keeps the first reminders in delivery order. Up to three Tasks from one sender and twelve in total can await delivery to one person. Additional Tasks appear in the inbox and count toward the badge on the next delivery. Each minute the server admits up to 12 reminder events from one sender and 48 for one recipient, across all their devices.

Pier stores its VAPID identity with the subscriptions in Postgres. Include it in normal database backups. The server delivers directly over HTTPS to Apple, Google, Mozilla and Microsoft push services. By default it uses the instance's HTTPS origin as its VAPID contact. Operators can set `PIER_VAPID_SUBJECT` on the server to an operator contact URI, such as `mailto:admin@example.org`. A local test instance sending to Apple needs an externally valid contact URI.
