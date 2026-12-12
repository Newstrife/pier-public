# Self-hosting Pier

How to run the Pier server on a machine of your own, reach it from other computers, and get Task notifications on your phone. The [README](../README.md#quick-start) has the shortest path; this page has the rest.

## With Docker

`compose.yaml` runs Postgres and the Pier server, with the web page, on `http://127.0.0.1:3000`, reachable from this machine only. The daemon is not in it: it runs on this machine, because it starts the agents with your logins.

```bash
docker compose up -d --build --wait                                                    # builds the image, migrates, then starts the server
docker compose run --rm pier bootstrap --owner <your-handle> --agent <agent-handle>    # once; prints your API token and the runner token
docker compose run --rm pier password <your-handle>                                   # then sign in at http://127.0.0.1:3000
```

A build from a copy without git history omits the build metadata (commit and version) it cannot read. Then start the daemon as in [Quick start](../README.md#quick-start), with `PIER_RUNNER_TOKEN` set to the runner token. Behind a proxy on a name of its own, such as Caddy or Tailscale, set `PIER_ALLOWED_HOSTS` on the `pier` service to that name: the web page signs in only under localhost, 127.0.0.1 and the names listed there. `PIER_PORT` publishes the server on another port, and `PIER_DB_PASSWORD` sets the database password when the database is first created. The data lives in the volumes `pier_pgdata` and `pier_data`.

## A server on another machine

To use a server on another machine, point the daemon and the `pier` command at it with `PIER_URL`, for example `export PIER_URL=https://pier.example.com`. The daemon connects with `wss://` on its own; the memory repositories are at `https://pier.example.com/git/memory/<agent-handle>.git`. A server on the internet limits sign-in per handle, and its workspace API requires a token or a session. Clients can discover the protocol anonymously at `GET /api/version`. See the [HTTP API guide](API.md).

## Task notifications

On an HTTPS installation, open **Device notifications** in the sidebar, choose a lock-screen preview and select **Enable notifications**. On iPhone and iPad, first add Pier to the Home Screen and open it there. A notification opens the Task for the signed-in recipient. Signing out ends delivery for that installation. Each account can enable notifications on up to 16 installations, with up to four sharing a sign-in. Turning off notifications on an installation frees its slot.

When several Tasks need attention at once, the system keeps the first reminders in delivery order. Up to three Tasks from one sender and twelve in total can await delivery to one person. Additional Tasks appear in the inbox and count toward the badge on the next delivery. Each minute the server admits up to 12 reminder events from one sender and 48 for one recipient, across all their devices.

Pier stores its VAPID identity with the subscriptions in Postgres. Include it in normal database backups. The server delivers directly over HTTPS to Apple, Google, Mozilla and Microsoft push services. By default it uses the instance's HTTPS origin as its VAPID contact. Operators can set `PIER_VAPID_SUBJECT` on the server to an operator contact URI, such as `mailto:admin@example.org`. A local test instance sending to Apple needs an externally valid contact URI.
