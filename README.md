# pi-omniroute-sync

[![npm version](https://img.shields.io/npm/v/pi-omniroute-sync.svg?style=flat-square)](https://www.npmjs.com/package/pi-omniroute-sync)
[![npm downloads](https://img.shields.io/npm/dm/pi-omniroute-sync.svg?style=flat-square)](https://www.npmjs.com/package/pi-omniroute-sync)

Connect [Pi Coding Agent](https://pi.dev) and [Oh My Pi](https://omp.sh) to [OmniRoute](https://github.com/diegosouzapw/OmniRoute) with one `omni` provider: automatic model discovery and sync, unified routing, prompt-cache affinity, usage quotas, and cost analytics.

Keep using the normal `/model <model-id>` workflow—this extension does not create a second OmniRoute provider or a separate manual model list.

## What You Get

- One package for both `pi` and `omp`.
- Interactive setup with `/omni setup`.
- A polished, tabbed `/omni config` overlay.
- Stable session affinity and prompt-cache reuse through OmniRoute's `x-session-id` header.
- Models in the standard `/model` picker.
- Strict filtering based on active OmniRoute provider connections when management endpoints are available.
- Catalog metadata for context windows, output limits, vision, tool calling, and reasoning effort tiers.
- Optional include and exclude model globs.
- Optional global `auto` and `auto/*` routing models.
- Real cost metadata from OmniRoute's pricing API, with zero-cost fallback when pricing is unavailable.
- Background catalog autosync while a session is running, configurable from `/omni config` or `/omni autosync`.
- On-demand `/omni usage` for remaining credits and quota windows per configured account (Codex 5h/weekly, OpenRouter/DeepSeek balances, banked resets) and `/omni costs` for cost/token analytics.
- Secure extension-owned settings; the configured API key is persisted to the host catalog (YAML for OMP, JSON for Pi) so hosts can authenticate on gateways that require keys. Environment-only keys are never copied.
- Health status, model browsing, and direct model testing commands. Health checks use OmniRoute's lightweight `/api/health/ping` endpoint instead of downloading the full model catalog.

## Requirements

You need:

- A running OmniRoute server.
- If OmniRoute authentication is enabled, an inference API key with `manage` or `admin` scope. The extension uses the same key for `/v1` inference and the management-protected `/api/providers` and `/api/pricing` endpoints during model synchronization.
- Either:
  - Pi Coding Agent (`@earendil-works/pi-coding-agent`), or
  - Oh My Pi (`@oh-my-pi/pi-coding-agent`).

The OMP adapter supports both the pre-19.2 UI (including 19.1.1) and OMP 19.2's reactive UI. Its configuration dialog uses the row-rendering interface shared by both versions, with a host-independent inline editor and keyboard handling; it does not import legacy Pi TUI components. Pi continues to use its native inline editor. OMP controls overlay positioning; Pi retains the configured overlay sizing.

## Installation

### Pi Coding Agent

Install from npm:

```bash
pi install pi-omniroute-sync
```

Or install directly from GitHub:

```bash
pi install git:github.com/JasonLandbridge/pi-omniroute-sync
```

### Oh My Pi

Install from npm:

```bash
omp install pi-omniroute-sync
```

Or install directly from GitHub:

```bash
omp install git:github.com/JasonLandbridge/pi-omniroute-sync
```

## Quick Start

After installing the package for [Pi](#pi-coding-agent) or [Oh My Pi](#oh-my-pi), the fastest path is:

1. Start `pi` or `omp`.
2. Run:

   ```text
   /omni setup
   ```

3. Enter the OmniRoute base URL, for example:

   ```text
   http://localhost:20128
   ```

   You may enter a URL ending in `/v1`; the extension normalizes it to the server base URL.

4. Enter an OmniRoute inference API key, or leave it empty if your server does not require authentication. Management scope is optional; it enables stricter provider filtering and pricing lookup.
5. Open the normal model picker:

   ```text
   /model
   ```

6. Select an OmniRoute-backed model and chat normally.

You can rerun `/omni setup` whenever the server URL or API key changes. Pressing Enter at the API-key prompt preserves an existing key. Setup also probes the key's management scope: a `manage`-scoped key enables `/omni usage`, `/omni costs`, strict provider filtering, and pricing; an inference-only key is reported as a warning, and the extension keeps working without those features.

At startup, a failed health probe is provisional: the extension waits 10 seconds and performs a fresh `/api/health/ping` recheck before showing a warning. If the gateway recovers during that grace period, the warning and degraded status are suppressed.

## Commands

| Command | What it does |
|---|---|
| `/omni` | Shows the server URL, provider name, reachability, and whether a settings file exists. |
| `/omni setup` | Prompts for the server URL and API key, verifies `/v1/models`, saves the settings, and synchronizes models. |
| `/omni sync` | Discovers models, updates the host catalog (`models.yml` for OMP, `models.json` for Pi), registers the provider, and records a successful-sync timestamp. |
| `/omni models` | Discovers and lists available models grouped by provider prefix. |
| `/omni models <search>` | Lists models whose ID or display name contains the search text. |
| `/omni usage` | Shows remaining credits and quota windows (Codex 5h/weekly, OpenRouter credits, provider balances) per configured account, from the gateway's cached Provider Limits data. Requires a management-scoped key. |
| `/omni costs [1d\|7d\|30d\|90d\|ytd\|all]` | Shows cost, request/token totals, success rate, latency, and fallbacks from OmniRoute's usage analytics. Defaults to `1d`. Requires a management-scoped key. |
| `/omni test <model-id>` | Sends a small non-streaming request through the configured inference API (`/v1/responses` in Pi or `/v1/chat/completions` in OMP) and displays the result. |
| `/omni dashboard` | Displays the configured OmniRoute base URL. `/omni dash` is also accepted. |
| `/omni config` | Opens the Summary and Config overlay in TUI mode, including the autosync interval, gateway tok/s display, and agent-tools toggles. |
| `/omni autosync [status\|on\|off\|<seconds>]` | Shows or changes the background catalog refresh interval in seconds. `0`/`off` disables it; the default is 300 seconds (5 minutes). |
| `/omni help` | Displays the built-in command summary. |

Examples:

```text
/omni models gemini
/omni test openai/gpt-5
/omni sync
/omni autosync 300
```

Autosync runs only while the host session is active. It refreshes the catalog in the background, keeps the last successful catalog when a refresh fails, and stops when the session shuts down. If background refresh warnings are not useful, run `/omni autosync off`; inference continues using the last successful catalog, and `/omni sync` remains available for manual refreshes. The interval is also editable as **Auto-sync interval** in the `/omni config` dialog; enter seconds, or `0` to disable it.

After a failed background refresh, the extension waits 10 seconds and retries before showing a warning. If the retry succeeds, no warning appears. Persistent failures produce one warning per outage, without dumping the gateway's HTML error page. The last successful catalog stays available, scheduled syncs continue, and a successful sync resets the warning state.

Start with `/omni models` to browse the catalog; use `/omni usage` for quota windows, `/omni costs` for analytics, and `/omni config` for settings.

## Usage and costs

Two on-demand commands read OmniRoute's management endpoints:

### `/omni usage` — remaining credits and quota windows

Shows, for every **configured account/connection**, what is left:

- Per **provider connection**: provider, account name, active/inactive state, and plan (e.g. `plus`, `prolite`, `DeepSeek`, `OpenRouter`).
- Per **quota window**: remaining percent, used/total, reset time, and `unlimited` balances. Codex windows are labeled `5h window` and `weekly window`.
- **Banked reset credits**: listed per account when the gateway reports them. Expiry datetimes render automatically when the gateway includes them (`banked resets  2 · expiring 2026-12-01 10:00Z`); OmniRoute currently exposes only the count, so the expiry line appears once upstream reports the datetimes.
- **Credits/balances**: providers that report a money balance (DeepSeek `credits_usd`, OpenRouter `credits`) render as `$7.71 of $10.00 left (77% left)`.
- **Account errors**: expired or unauthorized accounts are flagged with the gateway's message (e.g. "Codex token expired or access denied").
- **Cache age**: each entry shows when the gateway last synced it, and marks it stale when older than twice the auto-sync interval.

The command reads the gateway's cached Provider Limits data (`/api/usage/provider-limits`) plus the connection list (`/api/providers`), so it is fast and does not trigger upstream quota refreshes.

```text
/omni usage
```

### `/omni costs` — cost and token analytics

`/omni costs` renders usage analytics for a range:

- requests, success rate, average latency, cost, prompt/completion tokens, and fallbacks.

It intentionally does not show remaining limits — `/omni usage` is the authoritative limits view (the analytics quota table reports connection-level placeholders that can contradict real window usage).

Ranges follow OmniRoute's analytics API: `1d` (default), `7d`, `30d`, `90d`, `ytd`, and `all`.

```text
/omni costs        # last 24 hours
/omni costs 7d     # last 7 days
```

### Management scope

Both commands read management-protected endpoints. The configured API key needs `manage` (or `admin`) scope; inference-only keys get a clear warning and the rest of the extension keeps working. `/omni setup` probes the key's scope and reports it after saving, so you know up front whether usage, costs, pricing, and strict provider filtering are available. Nothing polls in the background — reports are fetched only when you run a command.


## Settings

| Host | Settings file |
|---|---|
| Pi | `~/.pi/agent/extensions/pi-omniroute-sync/settings.json` |
| OMP | `~/.omp/agent/extensions/pi-omniroute-sync/settings.json` |

Default settings:

```json
{
  "serverUrl": "http://localhost:20128",
  "providerName": "omni",
  "onlyShowUsableModels": true,
  "showGlobalRoutingModels": true,
  "includeModels": [],
  "excludeModels": [],
  "syncOnStartup": true,
  "modelCacheTtlMinutes": 60,
  "autoSyncIntervalSeconds": 300,
  "showGatewayTokensPerSecond": false,
  "registerTools": false,
  "lastSuccessfulSyncAt": 0,
  "onUnreachable": "none",
  "fallbackModel": "",
  "apiKey": ""
}
```

### Settings reference

| Setting | Type | Default | Behavior |
|---|---|---:|---|
| `serverUrl` | string | `http://localhost:20128` | OmniRoute base URL. Trailing slashes and a trailing `/v1` are removed. |
| `providerName` | string | `omni` | Provider key registered in the host and stored in its model catalog. Keep this as `omni` for normal operation. |
| `onlyShowUsableModels` | boolean | `true` | Shows namespaced catalog models only when their provider has a usable OmniRoute connection. |
| `showGlobalRoutingModels` | boolean | `true` | Controls all IDs equal to `auto` or beginning with `auto/`. |
| `includeModels` | string[] | `[]` | If non-empty, advertised catalog models must match at least one pattern. |
| `excludeModels` | string[] | `[]` | Advertised catalog models matching any pattern are hidden. Excludes win over includes. |
| `syncOnStartup` | boolean | `true` | Performs at most one model synchronization during session startup when the cache is stale. |
| `modelCacheTtlMinutes` | number | `60` | Number of minutes before the last successful sync is stale. Must be non-negative; `0` means always stale. |
| `autoSyncIntervalSeconds` | number | `300` | Background catalog refresh interval in seconds while a session is running. Configure it in `/omni config` or `/omni autosync`; `0` disables autosync. |
| `showGatewayTokensPerSecond` | boolean | `false` | Displays gateway-reported tok/s after OmniRoute turns when enabled. Configure it in `/omni config`; disabling it does not affect inference requests. |
| `registerTools` | boolean | `false` | Registers the `omniroute_status` and `omniroute_sync` agent tools. Configure it in `/omni config`; takes effect on the next host restart. Autosync and the `/omni` commands do not depend on these tools. |
| `lastSuccessfulSyncAt` | number | `0` | Unix timestamp in milliseconds maintained automatically after successful syncs. `0` means no successful sync has been recorded. |
| `onUnreachable` | `"none"` \| `"host-fallback"` | `none` | When `host-fallback`, probe the configured `serverUrl` before send and hop to `fallbackModel` if the gateway is down or times out. Configure it in `/omni config`. |
| `fallbackModel` | string | empty | Authenticated host `provider/id` for the on-unreachable hop, for example `anthropic/claude-sonnet-4`. Empty means notify only. Configure it in `/omni config`. |
| `apiKey` | string | empty | Bearer token sent to OmniRoute. Stored in the protected extension settings file and copied to the `omni` provider entry in the host catalog (as `apiKey` with `auth: "apiKey"`). Keys supplied only through environment variables are never written to either file. |


Note: OmniRoute's `/v1/models` response can include models from providers that have no configured credentials or active connection. The default `onlyShowUsableModels: true` hides those catalog-only models when `/api/providers` is available. If provider verification is unavailable (for example, an inference-only key receives `403`), synchronization fails open and keeps the advertised catalog visible.

Models explicitly marked `enabled: false` are also hidden while usable-only filtering is enabled.

Set `onlyShowUsableModels` to `false` only when you intentionally want OmniRoute's full advertised model catalog.

## Model Glob Filtering

`includeModels` and `excludeModels` provide dependency-free filtering of advertised model IDs.

Supported tokens:

- `*` matches zero or more characters.
- `?` matches exactly one character.
- Every other character is matched literally.
- Matching is case-sensitive and applies to the complete model ID.

Example:

```json
{
  "includeModels": [
    "openai/*",
    "google/gemini-?"
  ],
  "excludeModels": [
    "*/deprecated-*",
    "openai/legacy-*"
  ]
}
```

This configuration:

- Allows all `openai/` IDs.
- Allows IDs such as `google/gemini-2`.
- Does not match `google/gemini-2.5` through the single `?` token.
- Removes matching deprecated or legacy IDs even when an include pattern matched.

For advertised catalog models, filters apply in this order:

1. Global routing visibility.
2. Usable-provider verification.
3. Include patterns, when the include list is non-empty.
4. Exclude patterns.

Synthetic global routing models added by the extension are controlled by `showGlobalRoutingModels`; include and exclude globs apply to models advertised by OmniRoute.

In `/omni config`, enter patterns as a comma-separated list. The extension stores them as JSON arrays.

## Global Routing Models

When `showGlobalRoutingModels` is enabled, the extension ensures these OmniRoute routing IDs are available:

```text
auto
auto/coding
auto/fast
auto/cheap
auto/offline
auto/smart
auto/lkgp
auto/best-chaos
auto/best-chat
auto/best-coding
```

If OmniRoute already advertises one of these IDs, the extension does not add a duplicate. OmniRoute resolves the selected route server-side.

Set:

```json
{
  "showGlobalRoutingModels": false
}
```

to hide `auto`, every current `auto/*` ID, and future advertised IDs in the same namespace. Ordinary IDs such as `openai/auto` are not treated as global routes.

Synthetic global models use zero cost metadata because they can route to different underlying models.

## Pricing

Every synchronization fetches model pricing from:

```text
GET /api/pricing
```

OmniRoute prices are interpreted directly as USD per million tokens and mapped to Pi's model metadata:

| OmniRoute field | Pi cost field |
|---|---|
| `input` | `cost.input` |
| `output` | `cost.output` |
| `cached`, then `cacheRead` | `cost.cacheRead` |
| `cache_creation`, then `cacheWrite` | `cost.cacheWrite` |

Missing values default to `0`. Every model receives complete cost metadata, including `tiers: []`, so Pi can safely consume both newly synchronized and older persisted model records.

A failure to fetch or parse `/api/pricing` falls back to zero-cost metadata; it does not abort synchronization or replace the existing provider with an incomplete result.

## Gateway Telemetry

When an OmniRoute-backed agent turn settles, the extension displays the gateway-reported generation speed as `tok/s N.N`. It reads `X-OmniRoute-Tokens-Per-Second` and the final stream metadata or usage field, including streamed SSE responses. If OmniRoute does not provide a value, it displays `tok/s —`.

The extension never derives tok/s from token counts and `X-OmniRoute-Latency-Ms`; latency includes time that is not generation. Telemetry is scoped to OmniRoute inference requests and is not shown for other providers. The display is disabled by default and can be enabled with **Show gateway tok/s** in `/omni config`.

## Catalog Metadata

Each synchronization maps OmniRoute `/v1/models` metadata onto the host model catalog:

| OmniRoute metadata | Pi/OMP model metadata |
|---|---|
| `context_length` or `max_input_tokens` | `contextWindow` |
| `max_output_tokens` or `max_tokens` | `maxTokens` |
| Missing output limit | Omits the output-token field on the wire through the host compatibility hook |
| `input_modalities` (or `input`) | The advertised `text` and `image` inputs |
| `output_modalities` (or `output`) | Only models that advertise `text` output or omit output metadata are eligible for the chat catalog |
| `capabilities.tool_calling` | `supportsTools` |
| `effort_tiers` (top-level or under `capabilities`) | Only advertised tiers are mapped. Pi maps `none` to `off` and preserves `ultra`. OMP retains `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, and `persistent`; unsupported `none` and `ultra` entries are omitted. |

The shared chat catalog maps `text` and `image`. PDF, video, generic attachments, and audio inputs do not imply image support. An explicit input list with no supported entries maps to `[]`; when the list is missing, the extension defaults to `text` and adds `image` only if `capabilities.vision` is `true`. An output list without `text`, including an explicitly empty list, does not qualify a model for chat.

Pi uses the Responses API by default. The OMP adapter uses OpenAI Chat Completions and preserves the same normal `/model <model-id>` workflow.

## Environment Overrides

Runtime configuration can be overridden with environment variables:

| Variable | Overrides |
|---|---|
| `OMNIROUTE_URL` | `serverUrl` (runtime provider registration only; health/hop probes still use the configured settings `serverUrl` after `/omni setup`) |
| `OMNIROUTE_API_KEY` | `apiKey` |
| `OMNIROUTE_PROVIDER_NAME` | `providerName` |
| `OMNIROUTE_ON_UNREACHABLE` | `onUnreachable` |
| `OMNIROUTE_FALLBACK_MODEL` | `fallbackModel` |

Example:

```bash
OMNIROUTE_URL=https://omniroute.example.com \
OMNIROUTE_API_KEY=secret \
pi
```

Environment variables take precedence at runtime. Sync copies only the API key saved in `settings.json` to the host model catalog. If you use only `OMNIROUTE_API_KEY`, sync leaves the provider entry without an `apiKey` and sets `auth` to `"none"`.

If an older version copied your environment key to `models.json`, run `/omni sync` after updating. A successful sync replaces the current provider entry. Rotate the key if anyone else could have read the file or its backups.

Health and on-unreachable probes use the configured `serverUrl` after `/omni setup`, even when you set `OMNIROUTE_URL`.

## Unreachable hop and host fallback

Catalog sync and the footer health status do not switch the active model by themselves. When OmniRoute is down or timing out, the next send still goes to `omni` unless you hop.

This package does **not** register a second OmniRoute provider. The Pi and OMP adapters use the host model registry and `setModel` API; manual switching stays:

```text
/model <model-id>
```

Optional settings automate that host switch:

```json
{
  "onUnreachable": "host-fallback",
  "fallbackModel": "anthropic/claude-sonnet-4"
}
```

Behavior:

1. Before the first request (`before_agent_start`) and each subsequent inference turn (`turn_start`), probe the configured `serverUrl` with `/api/health/ping`.
2. Connect failures, timeouts, and HTTP 408/5xx responses are unreachable. Other HTTP responses (for example, 401 or 429) indicate a reachable gateway and do not trigger a host hop.
3. After the failed turn settles, if the active model is still `omni` and `onUnreachable` is `host-fallback`, call the host `setModel` API for `fallbackModel`.
4. If the host provider is not authenticated, the extension notifies and leaves the current model unchanged. Use `/model anthropic/claude-sonnet-4` (or another already-logged-in host model) manually.

`onUnreachable: "none"` (the default) keeps today's status-only behavior. In `/omni config`, toggle **On unreachable** between `none` and `host-fallback`, then edit **Fallback model**. Leave the model empty to receive a warning without switching. The fallback must be a different host provider; `omni/...` is ignored.

For normal startup synchronization and complete configuration management, run `/omni setup` once so the extension-owned settings file exists. You can then keep secrets in environment variables if preferred.

## Files and Security

### Pi

| Path | Purpose |
|---|---|
| `~/.pi/agent/extensions/pi-omniroute-sync/settings.json` | All extension configuration, the API key, and the last successful sync timestamp. |
| `~/.pi/agent/models.json` | Persisted provider metadata and synchronized models. |

### Oh My Pi

| Path | Purpose |
|---|---|
| `~/.omp/agent/extensions/pi-omniroute-sync/settings.json` | All extension configuration, the API key, and the last successful sync timestamp. |
| `~/.omp/agent/models.yml` | Persisted provider metadata and synchronized models. An existing `models.yaml` is used when `models.yml` is absent. |

`settings.json` is the extension's only state/configuration file. Sync writes the saved API key to the host's model catalog as `apiKey` with `auth: "apiKey"`; an environment-only key is used at runtime but never persisted. With no saved key, the catalog entry uses `auth: "none"`. Catalog files are restricted to owner read/write access because they may contain credentials.

OMP reads and updates its canonical YAML catalog directly. If neither YAML filename exists, the extension reads legacy `models.json` as the migration source and creates `models.yml`, leaving JSON untouched. Once YAML exists, it takes precedence over JSON. A successful `/omni sync` replaces the configured provider's stale model list while preserving its extra options, other providers, top-level settings, and YAML comments. Invalid existing catalogs cause sync to fail without replacing the file or registering the new models. The runtime `yaml` dependency handles comment-preserving YAML updates.

Treat `settings.json` as a secret. Do not commit it or copy it into a repository.

## Agent-Callable Tools

Tool registration is **off by default** to keep agent context lean. Set `registerTools: true` in `/omni config` (or the settings file) and restart the host to enable them. Autosync and the `/omni` commands work regardless of this setting.

When enabled, the extension registers two tools that the active model may call:

### `omniroute_status`

Checks server reachability and reports:

- Whether OmniRoute is reachable.
- Whether the extension settings file exists.
- The server URL.
- The registered provider name.
- The effective `onUnreachable` action and `fallbackModel`.

### `omniroute_sync`

Performs the same strict discovery and provider update as `/omni sync`, then reports the synchronized model count and provider name.

Both tools honor cancellation from the host. Network requests combine host cancellation with bounded request timeouts.

## Troubleshooting

### OMP reports `Provider omni` during startup

Only enable one OmniRoute extension at a time. `pi-omniroute-sync` and `omniroute-agent-extension` both register the provider name `omni`; enabling both can cause startup validation errors. Disable or uninstall the older extension:

```bash
omp plugin disable omniroute-agent-extension
```

### The extension says OmniRoute is unconfigured

Run:

```text
/omni setup
```

If you configure only through environment variables, make sure `OMNIROUTE_URL` is present in the environment that launched Pi or OMP.

### Setup cannot reach `/v1/models`

Verify that:

- OmniRoute is running.
- `serverUrl` points to the server root, not an unrelated proxy path.
- The API key is valid if authentication is required.
- Pi or OMP can reach the host and port.

Then check:

```text
/omni
```

The footer health status uses OmniRoute's lightweight `/api/health/ping` endpoint, while `/v1/models` is reserved for synchronization. The same ping is used for on-unreachable probes against the configured `serverUrl`.

If the gateway stays down and you have another host provider authenticated, either run `/model <provider/id>` or open `/omni config` and set **On unreachable** to `host-fallback` with an authenticated **Fallback model**. A connection or timeout error is detected after the failed turn as well as by the pre-send liveness probe.

### A provider's models are missing

With `onlyShowUsableModels: true`, confirm in OmniRoute that the provider connection:

- Is active.
- Has no failed test status.
- Uses its configured custom provider prefix (`providerSpecificData.prefix`), `displayPrefix`, or has an alias mapping in `/api/pricing/models` when its catalog prefix differs from its canonical provider name.

If the key cannot access `/api/providers` or `/api/pricing/models`, the extension fails open and shows the advertised catalog instead of hiding every namespaced model. Pricing will be zero until a later successful sync.

Also inspect `includeModels` and `excludeModels`. Exclude patterns always win.

Use:

```text
/omni models <provider-or-model>
```

to inspect the currently discoverable set.

### `auto/*` routes are missing

Open `/omni config` and enable **Show global routing models**, or set:

```json
{
  "showGlobalRoutingModels": true
}
```

### Changes in `/omni config` disappeared

- Escape inside a text editor cancels only that field edit.
- Escape outside editing saves the draft and synchronizes.
- Ctrl+C intentionally discards the entire draft.

### A source edit is not reflected

If the extension is installed from a linked local package, run:

```text
/reload
```

For a direct one-off Pi load during development:

```bash
pi -e /path/to/pi-omniroute-sync/src/pi.ts
```

## Development

Install dependencies:

```bash
bun install
```

Validate changes:

```bash
bun run typecheck
bun run test
```

The release workflow runs semantic-release with Node.js 24.10.0 or newer because current semantic-release versions do not support Bun's Node compatibility runtime.

The test suite imports both Pi and OMP package entry points and covers their host-specific adapters, secure configuration, model normalization, strict provider filtering, provider aliases, global route filtering, glob matching, pricing mapping, startup staleness, staged dialog behavior, native input handling, save/discard semantics, configured-URL health probes, request-failure detection, and optional on-unreachable host fallback. This unit coverage replaces a separate import-only smoke script.

Package entry points:

| Host | Entry point |
|---|---|
| Pi | `src/pi.ts` |
| OMP | `src/omp.ts` |

The OMP adapter uses the `@earendil-works/pi-tui` compatibility scope so OMP can resolve its TUI imports through the host's built-in legacy package shim. This keeps the package compatible with OMP's isolated plugin installation without adding a duplicate TUI dependency.

Core implementation:

| File | Responsibility |
|---|---|
| `src/extension.ts` | Lifecycle hooks, commands, agent tools, setup, status, and dialog orchestration. |
| `src/provider.ts` | HTTP requests, discovery, filtering, pricing, provider registration, persistence, and startup staleness. |
| `src/unreachable.ts` | Configured-URL probe cache and optional host-fallback hop. |
| `src/config-dialog.ts` | Staged tabbed overlay and host-native inline editing. |
| `src/config.ts` | Defaults, environment overrides, paths, normalization, and secure settings persistence. |
| `src/contracts.ts` | Minimal host-neutral contracts used by both adapters. |
| `src/pi.ts` | Pi adapter and native Pi TUI injection. |
| `src/omp.ts` | OMP adapter and native OMP TUI injection. |

## License

[MIT](LICENSE)
