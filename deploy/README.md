# M15 private demo over public HTTPS

[Open SENTRA](https://omarchy.tail871729.ts.net:8443/). Log in as `presenter`. Retrieve the generated password privately on the host with `cat ~/.local/state/sentra-m15/presenter.password`. For a guest, use `deploy/configure omarchy.tail871729.ts.net:8443 guest1` and give only that person their generated password. Never send the Gemini key.

The demo runs from `deploy/m15` using the onboarding UI image `sentra-public-ui:753de2e`. [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) terminates HTTPS on port 8443 and forwards to nginx on loopback port 18081. The deployment uses the host's Docker daemon and a separate Compose project, private network and volumes. The machine must stay awake and online. No authorized dedicated Docker host was identified. This temporary deployment has no uptime guarantee.

## Start on the demo host

Use the repository root on this branch. The host already has Docker Compose, OpenSSL, Python 3, Tailscale with Funnel enabled and the onboarding frontend image. The server-side Gemini configuration is the existing private environment file. On a fresh checkout set SENTRA_ENV to the absolute path of an equivalent file, using the provider variables in .env.example. To recreate the onboarding image, run `git archive 753de2e:frontend | docker build -t sentra-public-ui:753de2e -`. For a UI-only rollback with SENTRA_ENV set, run `SENTRA_UI_IMAGE=sentra-ai-frontend:redesign-freeze deploy/stack up -d --no-deps --no-build frontend`.

```sh
export SENTRA_ENV=/mnt/projects/sentra-ai/.env
deploy/configure omarchy.tail871729.ts.net:8443
deploy/secret
deploy/stack up -d --build
tailscale funnel --bg --https=8443 http://127.0.0.1:18081
tailscale funnel status
```

The scripts use a private directory under `$XDG_STATE_HOME/sentra-m15` or `~/.local/state/sentra-m15`. Only nginx receives the password hashes. Only the public backend receives the provider secret as a read-only file. Recreate the backend after rotating the key with `deploy/secret && deploy/stack up -d --force-recreate --no-deps backend`. Finish pending runs first. To revoke access remove the account line from the private users file and force-recreate the frontend. Never publish the backend, Docker socket or development frontend.

## Operating limits

- Use synthetic inputs. Gemini receives live requests and tool results. Browser sessions use a secure HTTP-only cookie plus the authenticated account. Losing the cookie loses access to that session's runs, approvals and audit. The SQLite data and synthetic workspaces persist on this host. Use private browser windows on shared devices.
- Same-origin POST requests require the exact HTTPS Origin. No cross-origin access is enabled. Nginx limits bodies to 64 KiB, active requests to 32, traffic to 30 requests per second and POSTs to 12 per minute, with bursts of 50 and 6 respectively.
- Two unfinished runs per session, four across the demo, 40 starts per UTC day. Pending approvals count. If abandoned sessions fill the slots, restarting the public backend marks all unfinished runs failed.
- The demo serializes model calls and counts retries and scans toward 8 attempts per UTC minute and 48 per UTC day. Each request has a 96 KiB model input limit and 2048 output token limit. Local runs use the same provider account outside this budget. Upstream limits may be lower. Scripted mode needs no provider calls.
- The sandbox inherits the local restrictions, including disabled networking, read-only workspace, no capabilities and no shell. The baseline only simulates calls.

## Verification and rollback

For a deliberate live check, run `python3 deploy/smoke.py PUBLIC_IPV4` with a current public DNS answer for the URL above. This bypasses private MagicDNS resolution while retaining TLS verification. The check loads the frontend, verifies authentication and session isolation, then approves only the synthetic line count and report write. It consumes real Gemini quota.

To close public access and retain deployment data, run the following from this branch. Port 443 belongs to a different private service. Leave it alone.

```sh
tailscale funnel --https=8443 off
export SENTRA_ENV=/mnt/projects/sentra-ai/.env
deploy/stack down
```

The independent [local console](http://127.0.0.1:8080/) remains available. Keep its original Compose project bound to loopback.
