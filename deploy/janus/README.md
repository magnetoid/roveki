# Running Janus beside Roveki

Janus is Roveki's inside brain: it runs as one more service in Roveki's own
deployment, does its work inside Roveki through its own door, and asks a manager
before it deletes anything, changes many records at once, or sends anything to a
customer. Design: `docs/superpowers/specs/2026-11-29-janus-inside-brain-design.md`.

> **Not yet run end to end.** The Roveki side is tested (the door, the approval
> rule, the wake-up call against a stand-in server). A real Janus container
> talking to a real Roveki has not been run: the machine this was built on has no
> Docker and no model key. The steps below end with the checks that prove it.

## What you need

| Value | What it is | Where it comes from |
|---|---|---|
| `JANUS_API_SERVER_KEY` | lets Roveki wake Janus | `openssl rand -hex 32` |
| `ROVEKI_MCP_TOKEN` | Janus's key to its door into Roveki | Super Admin → Janus → Generate a key (shown once) |
| `JANUS_MODEL_API_KEY` | the language model Janus thinks with | your model provider |

And three lines to edit in `deploy/janus/config.yaml` under `model:` — the model
name, the provider's endpoint, and its context length.

## First start

1. Deploy Roveki as usual and sign in as an admin.
2. Super Admin → Janus → **Generate a key**. Copy it; it is not shown again.
3. Set the three values above in the deployment's environment, and edit the
   `model:` block in `deploy/janus/config.yaml`.
4. Start the stack with the overlay:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.janus.yml up -d
   ```

5. Check what Janus can actually do:

   ```bash
   JANUS_API_SERVER_KEY=… deploy/janus/check.sh
   ```

   It must print `OK: no built-in toolset is enabled; … Roveki tools
   registered.` If it prints `FAIL`, stop Janus and fix what it names before
   going further. The script needs the same variables in your shell (or in the
   `.env` beside the compose files) that the stack itself needs.
6. In Roveki, open **Janus** in the sidebar and press **Run now** on Morning
   review. Within a minute "What Janus has been doing" should start to fill. If
   Super Admin → Janus still says the key was "never used", Janus has not reached
   its door: see Troubleshooting.
7. When you are happy with what it does by hand, switch on **Run routines on
   schedule** in Super Admin → Janus.

## Updating Janus

Janus is updated on its own, without rebuilding Roveki:

1. Change the image in `docker-compose.janus.yml` (or set `JANUS_IMAGE`) to the
   new digest. Pin a digest, not a tag: the version tag is reused.
2. `docker compose -f docker-compose.yml -f docker-compose.janus.yml up -d janus`
3. Run `deploy/janus/check.sh` again. A new Janus version can add tool sets; the
   check is what tells you none of them is switched on.

Nothing is lost by replacing the container. What Janus knows about the business
is in Roveki — notes, tasks, proposals, the activity log — not in Janus.

## The brakes

- **Read-only** (Super Admin → Janus): Janus can look, every change and proposal
  is refused. Takes effect at once.
- **Revoke the key**: Janus's door shuts until a new key is generated and given
  to it.
- **Stop the service**: `docker compose … stop janus`. Roveki is unaffected.

## Troubleshooting

- **The key shows "never used".** Janus connects to Roveki once, when it starts.
  If Roveki was not healthy yet, or the key was wrong, it came up with no tools
  and does not retry. Fix the cause, then restart the `janus` service.
- **"Janus refused the API key" on Run now.** `JANUS_API_KEY` in Roveki (or the
  key saved in Super Admin → Janus) does not match `API_SERVER_KEY` in Janus.
- **Runs start but nothing appears.** Look at Janus's logs for the model
  provider: a wrong endpoint or model name fails there, not in Roveki.
- **Everything is refused.** Read-only is on, or Janus has reached its hourly
  limit of individual changes.

## What Janus must never be given

No shell, no file access, no web, no browser and no memory of its own:
`config.yaml` turns each of these off, and `check.sh` confirms it on the running
container. No route to the database or Redis: the overlay puts Janus on its own
network, shared only with the app. Port 8642 is never published: whoever can
reach it with the API key can rewrite Janus's configuration.

Janus can reach the internet, because it has to reach its model provider. If
your provider is reachable on a private network, make the `janus` network
`internal: true`.
