# Codex worker

Dossier uses the official Codex app server, pinned to **0.162.1**, with ChatGPT device login. Tasks and schedules that use the main AI provider use the activated account. To score postings with Codex, use the built-in AI scorer and leave the separate scoring provider off. API keys are not accepted by this provider. Other providers remain available.

## Docker Desktop or a Docker server

Generate a separate worker secret in PowerShell:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Set `DOSSIER_CODEX_WORKER_SECRET=<generated value>` in the Compose `.env`. Keep the app password, session secret, and database setup described in the main README.

From a development checkout:

```powershell
docker compose -f compose.yml -f compose.codex.yml up -d --build
```

For production from this checkout:

```powershell
docker compose -f compose.production.yml -f compose.codex.yml up -d --build
```

The app image must include this change. Before a release containing it is published, build the checkout's production target and set `DOSSIER_IMAGE` to that local tag:

```powershell
docker build --target production -t dossier:codex .
```

Set `DOSSIER_IMAGE=dossier:codex` alongside the worker secret. Production migrations run at application startup. Never use an older application image with Codex selected.

Build both services from this branch. The standard Dossier app image does not include this integration.

Open **Settings → AI provider → Codex — Sign in with ChatGPT**. Connect, visit the official device-login URL, enter the code, then choose a discovered model and activate. Device login must be enabled for the ChatGPT account or allowed by its workspace. A failed connection explains the next action; it never falls back to API billing.

The worker has no published port. Its control network connects only to Dossier, with a separate network for outbound OpenAI access. No source, application data, Google credentials, database network, browser profile, or Docker socket is mounted. It runs without Linux capabilities, with a read-only root filesystem and temporary scratch storage.

The named `codex-auth` volume preserves this installation's login across restarts. It is not your desktop Codex home. Codex manages token refresh. Treat this volume as a password: credentials use Codex's file store, which is plaintext at rest. Restrict Docker/host access and use host disk encryption. Host administrators can access credentials and process memory; the worker does not protect against a compromised host administrator.

## Native Node on Windows or Linux

Use Node 24. Run `npm ci --ignore-scripts` inside this directory. The lockfile installs the matching official native binary. Supported runtime architectures are x64 and ARM64; the main Dossier app retains its own platform requirements.

Provision a **dedicated restricted operating system account** for the worker. Use a service manager or Windows service wrapper to start `node <absolute-worker-directory>/server.mjs` as that account, with:

```dotenv
DOSSIER_CODEX_HOME=<absolute-private-credential-directory>
DOSSIER_CODEX_SCRATCH=<absolute-private-temporary-directory>
DOSSIER_CODEX_BIND=127.0.0.1
DOSSIER_CODEX_PORT=4080
DOSSIER_CODEX_WORKER_SECRET_FILE=<absolute-protected-shared-secret-file>
```

Set these in Dossier's service environment:

```dotenv
DOSSIER_CODEX_WORKER_URL=http://127.0.0.1:4080
DOSSIER_CODEX_WORKER_SECRET_FILE=<same-protected-shared-secret-file>
```

Only Dossier and the worker identities may read the shared-secret file. Only the worker may read/write its credential and scratch directories. On Windows configure NTFS ACLs explicitly: POSIX mode bits do not provide Windows account isolation. On Linux use owner-only credential/scratch directories (`0700`) and credential files (`0600`), and a restricted group or ACL for the shared secret. Deny the worker account access to Dossier's source, `.env`, database files, backups, downloads, and other users' homes. Do not run both services under your normal desktop account when isolation is required.

Start with an empty scratch directory on every service start and remove it after the worker has fully stopped. Use service memory/process limits, restart backoff, and a dedicated temporary-directory policy. Native service provisioning requires administrator rights and must be reviewed for the host; the application does not create users or change system ACLs.

Do not use a LAN/public worker endpoint. Native loopback and the private Compose service are the supported transports. Add `CODEX_CA_CERTIFICATE` to the worker environment if a corporate TLS proxy requires a trusted PEM bundle; TLS verification stays enabled.

## Operations and recovery

- Model discovery and account/usage status do not generate content. **Test connection** performs a small generation and consumes usage.
- All generations, including Gmail, the job agent, correction retries, and connection tests, share one worker slot. The queue admits at most 32 waiting requests and has a five-minute queue timeout.
- Generation defaults to five minutes; `DOSSIER_AI_TIMEOUT_SECONDS` overrides it. Cancellation interrupts Codex and prevents late results from being saved. Uncertain failures are not replayed automatically; use Dossier's explicit Retry.
- Usage windows shown in Settings are account-wide information reported by Codex. They are not a Dossier-only billing meter. Account/workspace restrictions and account limits still apply.
- Disconnect cancels AI work and clears this worker's local login. It does not sign out your independent desktop Codex installation. For remote revocation, use OpenAI account controls.
- Imports never import Codex credentials or activate imported Codex settings. Activate again on the destination. Delete everything requires successful worker credential cleanup; restore worker access and retry if cleanup fails.
- Worker logs, transient state, and ephemeral threads are excluded from Dossier exports/backups. Scratch storage can contain sensitive diagnostics; do not add it to host backups or support bundles. Do not publish runtime stderr or OAuth caches.
- To rotate the worker secret, stop the app and worker, replace the shared secret for both, and restart them together. To rotate/revoke OAuth credentials, disconnect and reconnect. Changing `DOSSIER_SECRET` does not revoke the worker's independent OAuth cache.
- On a worker crash, reconnect status is recovered from its protected credential store; interrupted requests must be retried explicitly. Existing saved Dossier documents are unaffected.
- Roll back by selecting a supported older provider and disconnecting Codex first. Keep the additive database migration. Version-4 exports require the updated importer; versions 1–3 remain readable.
- The single-process hosting recipes (CapRover/Coolify/Dokploy) need an additional private worker service and its secret/volume/network configuration. Do not expose the control port through their public proxies.

## Validation

```powershell
npm test
```

These tests use protocol fixtures, local HTTP, and an empty native runtime home; they do not sign into OpenAI or generate using a real account. A live acceptance check must be performed separately by the account owner: connect, activate, test a small structured task and refinement, inspect usage, restart, disconnect, and confirm credential cleanup. No credentials belong in tests, commits, screenshots, exports, or CI artifacts.
