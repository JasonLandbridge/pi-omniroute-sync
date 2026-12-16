# Contributing

## Setup

```bash
bun install
```

## Development Scripts

| Command | Purpose |
|---|---|
| `bun run typecheck` | Type-check the TypeScript source and tests. |
| `bun run test` | Run the complete Vitest unit suite. |
| `bun run release` | Run semantic-release with Node; intended for the release workflow, not routine local development. Requires Node 24.10.0 or newer. |

The unit suite imports both package entry points and verifies their host-specific options and native input construction. A separate import-only smoke script is intentionally unnecessary.

## Local Testing

Load the Pi adapter directly from this checkout:

```bash
pi -e ./src/pi.ts
```

Or install the package from GitHub:

```bash
pi install git:github.com/JasonLandbridge/pi-omniroute-sync
```

Then exercise the user flow:

```text
/omni setup
/omni config
/omni autosync status
/omni sync
/model
```

When testing a linked local package after source changes, run `/reload` in Pi or OMP.

## Before Opening a PR

Run:

```bash
bun run typecheck
bun run test
git diff --check
npm pack --dry-run
```

The test suite covers:

- Pi and OMP adapter loading and host-specific configuration.
- Settings defaults, normalization, secure persistence, and environment-independent paths.
- Responses/Completions provider metadata, explicit versus missing catalog modalities, legacy model normalization, and request compatibility filtering.
- Strict usable-provider filtering and provider aliases, including management-endpoint fail-open behavior.
- Global route detection and visibility.
- Include/exclude glob matching and precedence.
- Pricing field mapping and invalid numeric values.
- Startup synchronization staleness and TTL boundaries.
- Autosync lifecycle, interval validation, setup activation, shutdown cleanup, and environment-secret preservation.
- Sync with `OMNIROUTE_API_KEY` set: verify runtime authentication, check both files with and without a saved key, and confirm a 401 leaves the catalog untouched.
- Gateway telemetry header and final-stream parsing, provider scoping, missing-value handling, stale-value protection, and display-setting toggling.
- Background timer UI guards (health timer and auto-sync notifications) against stale extension generations after host reloads.
- Cost analytics (`/omni costs`): analytics parsing, report formatting, failure handling, and management-denied keys; setup-time management-scope detection.
- Usage limits (`/omni usage`): connection/cache joining, Codex 5h/weekly window labels, money balances, unlimited quotas, banked reset credit counts and expiry rendering, stale-cache marking, orphan cache entries, and management-denied keys.
- Per-turn configured `serverUrl` health probes (not only `OMNIROUTE_URL`), 408/5xx/network failure classification, thrown request-failure detection, final-settle fallback switching, and optional on-unreachable host fallback settings.
- Config-dialog navigation, staged editing, native key handling, masking, validation, autosync interval editing, save/discard behavior, and in-place synchronization.

For behavior that depends on a real OmniRoute deployment, also verify `/omni setup`, `/omni sync`, `/omni test <model>`, and model selection manually.

## Documentation Rules

Keep documentation synchronized with behavior:

- User-visible setup, commands, settings, model behavior, package scripts, and dependencies belong in `README.md`.
- Development workflow and test expectations belong in `CONTRIBUTING.md`.

Do not document separate state files or configuration paths unless the implementation actually creates them. The extension's only state/configuration file is its protected `settings.json`; the provider registry is OMP's `models.yml` (or existing `models.yaml`) or Pi's `models.json`.

## Coding Rules

- Keep host adapters in `src/pi.ts` and `src/omp.ts`.
- The OMP adapter uses the `@earendil-works/pi-tui` compatibility scope so OMP's plugin loader can resolve TUI imports through its legacy package shim.
- Put shared behavior in the narrowest existing module under `src/`.
- Preserve the normal `/model <model-id>` experience and the single `omni` provider; do not install or enable another OmniRoute extension alongside this package.
- Use the host's native Responses implementation and TUI input/key handling.
- Persist the settings-file API key in the host's model catalog (`apiKey` + `auth: "apiKey"`) so hosts can authenticate on key-required gateways; when no key is configured, persist `auth: "none"` (keyless). Never persist keys that come only from environment variables.
- Preserve unrelated providers, provider options, top-level settings, and YAML comments. Test OMP's YAML precedence, JSON migration, supported effort levels, invalid-file handling, and Pi's unchanged JSON format.
- Keep synchronization transactional: failed discovery must preserve the previous registered and persisted model catalog.
- Propagate cancellation through network operations and retain bounded timeouts.
- Prefer targeted changes and tests over new abstractions or dependencies.

## Commit Style

Releases use Conventional Commits. Examples:

```text
fix: reject non-finite pricing metadata
feat: add model include globs
feat!: replace a settings property
```

Common release effects:

- `fix:` produces a patch release.
- `feat:` produces a minor release.
- `BREAKING CHANGE:` or `!` produces a major release.
