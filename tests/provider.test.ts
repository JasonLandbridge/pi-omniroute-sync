import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { parse } from "yaml";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { checkHealth, discoverModels, globMatches, isGlobalRoutingModel, isSyncStale, modelCost, normalizePersistedModels, probeHealth, probeManagementScope, providerCompat, PROVIDER_COMPAT, registerOmniProvider, reloadOmniProvider, setHost, setInferenceApi, shouldIncludeModel, transformProviderPayload, usableProviderAliases } from "../src/provider.ts";
import { loadConfig, loadSettings, modelsPath, saveConfig, settingsPath } from "../src/config.ts";

const fetchStub = vi.spyOn(globalThis, "fetch");

afterEach(() => {
	fetchStub.mockReset();
	vi.unstubAllEnvs();
	setHost("pi");
});

it("uses OmniRoute's supported session-affinity headers", () => {
	expect(PROVIDER_COMPAT.sessionAffinityFormat).toBe("openrouter");
	expect(PROVIDER_COMPAT.promptCacheSessionHeader).toBe("x-session-id");
});

it("emits sessionAffinityFormat only for Pi hosts", () => {
	expect(providerCompat("pi")).toMatchObject({ sessionAffinityFormat: "openrouter", promptCacheSessionHeader: "x-session-id" });
	expect(providerCompat("omp")).toEqual({ promptCacheSessionHeader: "x-session-id", supportsLongCacheRetention: true });
});

it("persists host-appropriate compat for omp and pi", async () => {
	fetchStub.mockImplementation(async (input) => {
		const url = String(input);
		const body = url.endsWith("/v1/models") ? { data: [{ id: "openai/gpt-5", name: "GPT-5" }] } : {};
		return new Response(JSON.stringify(body), { status: 200 });
	});
	const agentHome = mkdtempSync(join(tmpdir(), "pi-omni-provider-"));
	saveConfig(agentHome, { serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" });
	const config = { serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" };
	const settings = { onlyShowUsableModels: false, showGlobalRoutingModels: false, includeModels: [], excludeModels: [], syncOnStartup: true, modelCacheTtlMinutes: 60, autoSyncIntervalSeconds: 300, showGatewayTokensPerSecond: true, lastSuccessfulSyncAt: 0, onUnreachable: "none" as const, fallbackModel: "", serverUrl: "http://localhost:20128", providerName: "omni", apiKey: "secret", registerTools: false };

	setHost("omp");
	await registerOmniProvider({ registerProvider: vi.fn() } as never, agentHome, config, settings);
	let persisted = parse(readFileSync(join(agentHome, "models.yml"), "utf8"));
	expect(persisted.providers.omni.compat.sessionAffinityFormat).toBeUndefined();
	expect(persisted.providers.omni.models[0].compat.sessionAffinityFormat).toBeUndefined();

	setHost("pi");
	await registerOmniProvider({ registerProvider: vi.fn() } as never, agentHome, config, settings);
	persisted = JSON.parse(readFileSync(join(agentHome, "models.json"), "utf8"));
	expect(persisted.providers.omni.compat.sessionAffinityFormat).toBe("openrouter");
	expect(persisted.providers.omni.models[0].compat.sessionAffinityFormat).toBe("openrouter");
});

it.each(["models.yml", "models.yaml"])("updates OMP's %s without losing unrelated configuration or comments", async (filename) => {
	setHost("omp");
	const agentHome = mkdtempSync(join(tmpdir(), "omp-omni-provider-"));
	const path = join(agentHome, filename);
	writeFileSync(path, "# My catalog\nproviderIcons:\n  other: cpu\nproviders:\n  other: # Keep this provider\n    baseUrl: https://other.example/v1\n    models: []\n  omni:\n    headers:\n      x-custom: keep\n    apiKey: old-key\n    models:\n      - id: stale-model\n");
	const legacy = '{"providers":{"legacy":{"models":[]}}}';
	writeFileSync(join(agentHome, "models.json"), legacy);
	fetchStub.mockImplementation(async (input) => new Response(JSON.stringify(String(input).endsWith("/v1/models")
		? { data: [{ id: "current-model", effort_tiers: ["none", "low", "max", "ultra", "persistent"] }] } : {}), { status: 200 }));
	const config = { serverUrl: "http://localhost:20128", apiKey: "", providerName: "omni" };
	const registerProvider = vi.fn();
	await registerOmniProvider({ registerProvider } as never, agentHome, config, { ...loadSettings(agentHome), onlyShowUsableModels: false, showGlobalRoutingModels: false });

	const text = readFileSync(path, "utf8");
	const catalog = parse(text);
	expect(text).toContain("# My catalog");
	expect(text).toContain("# Keep this provider");
	expect(catalog.providerIcons).toEqual({ other: "cpu" });
	expect(catalog.providers.other).toEqual({ baseUrl: "https://other.example/v1", models: [] });
	expect(catalog.providers.omni.headers).toEqual({ "x-custom": "keep" });
	expect(catalog.providers.omni.auth).toBe("none");
	expect(catalog.providers.omni.apiKey).toBeUndefined();
	expect(catalog.providers.omni.models.map((model: { id: string }) => model.id)).toEqual(["current-model"]);
	expect(catalog.providers.omni.models[0].thinking).toEqual({ mode: "effort", efforts: ["low", "max", "persistent"] });
	expect(catalog.providers.omni.models[0].thinkingLevelMap).toBeUndefined();
	expect(statSync(path).mode & 0o777).toBe(0o600);
	expect(readFileSync(join(agentHome, "models.json"), "utf8")).toBe(legacy);
	expect(modelsPath(agentHome, "omp")).toBe(path);
	if (filename === "models.yaml") expect(existsSync(join(agentHome, "models.yml"))).toBe(false);
	expect(registerProvider.mock.calls[0][1].models[0].thinking).toEqual(catalog.providers.omni.models[0].thinking);
	registerProvider.mockClear();
	reloadOmniProvider({ registerProvider } as never, agentHome, config);
	expect(registerProvider.mock.calls[0][1].models.map((model: { id: string }) => model.id)).toEqual(["current-model"]);
});

it("migrates OMP's legacy JSON catalog while preserving other providers", async () => {
	setHost("omp");
	const agentHome = mkdtempSync(join(tmpdir(), "omp-omni-provider-"));
	const legacy = JSON.stringify({ providers: { other: { baseUrl: "https://other.example", models: [] }, omni: { models: [{ id: "stale" }] } } });
	writeFileSync(join(agentHome, "models.json"), legacy);
	fetchStub.mockImplementation(async (input) => new Response(JSON.stringify(String(input).endsWith("/v1/models") ? { data: ["current"] } : {}), { status: 200 }));
	const config = { serverUrl: "http://localhost:20128", apiKey: "saved-key", providerName: "omni" };
	saveConfig(agentHome, config);
	await registerOmniProvider({ registerProvider: vi.fn() } as never, agentHome, config, { ...loadSettings(agentHome), onlyShowUsableModels: false, showGlobalRoutingModels: false });
	const catalog = parse(readFileSync(join(agentHome, "models.yml"), "utf8"));
	expect(catalog.providers.other).toEqual({ baseUrl: "https://other.example", models: [] });
	expect(catalog.providers.omni.models.map((model: { id: string }) => model.id)).toEqual(["current"]);
	expect(catalog.providers.omni.apiKey).toBe("saved-key");
	expect(readFileSync(join(agentHome, "models.json"), "utf8")).toBe(legacy);
});

it("prefers models.yml over models.yaml and legacy JSON on reload", () => {
	setHost("omp");
	const agentHome = mkdtempSync(join(tmpdir(), "omp-omni-provider-"));
	for (const filename of ["models.yml", "models.yaml", "models.json"]) {
		writeFileSync(join(agentHome, filename), JSON.stringify({ providers: { omni: { baseUrl: "http://localhost:20128/v1", models: [{ id: filename, thinking: { mode: "effort", efforts: ["none", "high", "ultra"] }, thinkingLevelMap: { ultra: "ultra" } }] } } }));
	}
	const registerProvider = vi.fn();
	reloadOmniProvider({ registerProvider } as never, agentHome, { serverUrl: "http://localhost:20128", apiKey: "", providerName: "omni" });
	expect(registerProvider.mock.calls[0][1].models[0]).toMatchObject({ id: "models.yml", thinking: { mode: "effort", efforts: ["high"] } });
	expect(registerProvider.mock.calls[0][1].models[0].thinkingLevelMap).toBeUndefined();
});

it.each(["providers: [", "[]", "providers: []", "providers:\n  omni: []"])("leaves invalid OMP configuration untouched: %s", async (content) => {
	setHost("omp");
	const agentHome = mkdtempSync(join(tmpdir(), "omp-omni-provider-"));
	const path = join(agentHome, "models.yml");
	writeFileSync(path, content);
	fetchStub.mockImplementation(async (input) => new Response(JSON.stringify(String(input).endsWith("/v1/models") ? { data: ["current"] } : {}), { status: 200 }));
	const registerProvider = vi.fn();
	await expect(registerOmniProvider({ registerProvider } as never, agentHome, { serverUrl: "http://localhost:20128", apiKey: "", providerName: "omni" }, loadSettings(agentHome))).rejects.toThrow();
	expect(readFileSync(path, "utf8")).toBe(content);
	expect(registerProvider).not.toHaveBeenCalled();
	expect(loadSettings(agentHome).lastSuccessfulSyncAt).toBe(0);
});

it("normalizes unsupported OMP-only effort lists without advertising a thinking control", () => {
	setHost("omp");
	const [model] = normalizePersistedModels([{ id: "legacy", thinking: { mode: "effort", efforts: ["none", "ultra"] }, thinkingLevelMap: { off: "none", ultra: "ultra" } }]);
	expect(model.thinking).toBeUndefined();
	expect(model.thinkingLevelMap).toBeUndefined();
});

it("preserves unrelated Pi JSON providers and options on sync and reload", async () => {
	const agentHome = mkdtempSync(join(tmpdir(), "pi-omni-provider-"));
	const path = modelsPath(agentHome);
	writeFileSync(path, JSON.stringify({ customSetting: true, providers: { other: { models: [{ id: "other" }] }, omni: { headers: { "x-custom": "keep" }, models: [{ id: "old" }] } } }));
	fetchStub.mockImplementation(async (input) => new Response(JSON.stringify(String(input).endsWith("/v1/models") ? { data: [{ id: "new", effort_tiers: ["none", "high", "ultra"] }] } : {}), { status: 200 }));
	const config = { serverUrl: "http://localhost:20128", apiKey: "", providerName: "omni" };
	const registerProvider = vi.fn();
	await registerOmniProvider({ registerProvider } as never, agentHome, config, { ...loadSettings(agentHome), onlyShowUsableModels: false, showGlobalRoutingModels: false });
	const catalog = JSON.parse(readFileSync(path, "utf8"));
	expect(catalog.customSetting).toBe(true);
	expect(catalog.providers.other).toEqual({ models: [{ id: "other" }] });
	expect(catalog.providers.omni.headers).toEqual({ "x-custom": "keep" });
	expect(catalog.providers.omni.models[0].thinkingLevelMap).toEqual({ off: "none", high: "high", ultra: "ultra" });
	expect(existsSync(join(agentHome, "models.yml"))).toBe(false);
	registerProvider.mockClear();
	reloadOmniProvider({ registerProvider } as never, agentHome, config);
	expect(registerProvider.mock.calls[0][1].models[0]).toMatchObject({ id: "new", thinkingLevelMap: { off: "none", high: "high", ultra: "ultra" } });
});

it("checks OmniRoute's lightweight health endpoint", async () => {
	fetchStub.mockResolvedValue(new Response(null, { status: 200 }));

	expect(await checkHealth({ serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" })).toBe(true);
	expect(fetchStub).toHaveBeenCalledWith(
		"http://localhost:20128/api/health/ping",
		expect.objectContaining({ headers: { Authorization: "Bearer secret" } }),
	);
});

it("treats reachable non-success health responses as unhealthy, not unreachable", async () => {
	fetchStub.mockResolvedValue(new Response(null, { status: 401 }));

	expect(await probeHealth({ serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" })).toEqual({
		ok: false,
		unreachable: false,
	});
});

it("probes management scope from the provider management endpoint", async () => {
	const config = { serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" };

	fetchStub.mockResolvedValueOnce(new Response(null, { status: 200 }));
	expect(await probeManagementScope(config)).toBe("manage");
	expect(fetchStub).toHaveBeenCalledWith(
		"http://localhost:20128/api/providers?limit=1",
		expect.objectContaining({ headers: { Authorization: "Bearer secret" } }),
	);

	fetchStub.mockResolvedValueOnce(new Response(null, { status: 403 }));
	expect(await probeManagementScope(config)).toBe("inference-only");

	fetchStub.mockResolvedValueOnce(new Response(null, { status: 500 }));
	expect(await probeManagementScope(config)).toBe("unknown");

	fetchStub.mockRejectedValueOnce(new Error("offline"));
	expect(await probeManagementScope(config)).toBe("unknown");
});

it("normalizes legacy persisted models for Responses and cost tiers", () => {
	const [model] = normalizePersistedModels([{ id: "codex/gpt-5", name: "GPT-5" }, {}, { id: "" }]);

	expect(model.api).toBe("openai-responses");
	expect(model.omitMaxOutputTokens).toBe(true);
	expect(model.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tiers: [] });
	expect(normalizePersistedModels([{}, { id: "" }])).toEqual([]);
});

it("migrates persisted models to the active host API and omits unknown output caps", () => {
	setInferenceApi("openai-completions");
	try {
		const [model] = normalizePersistedModels([{ id: "openai/gpt-5", api: "openai-responses", contextWindow: 200_000 }]);
		expect(model.api).toBe("openai-completions");
		expect(model.maxTokens).toBe(200_000);
		expect(model.omitMaxOutputTokens).toBe(true);
	} finally {
		setInferenceApi("openai-responses");
	}
});

it("reloads legacy persisted models with the active host transport", () => {
	const agentHome = mkdtempSync(join(tmpdir(), "pi-omni-provider-"));
	writeFileSync(join(agentHome, "models.json"), JSON.stringify({
		providers: {
			omni: {
				baseUrl: "http://localhost:20128/v1",
				api: "openai-responses",
				models: [{ id: "openai/gpt-5", api: "openai-responses", contextWindow: 200_000 }],
			},
		},
	}));
	const registerProvider = vi.fn();
	setInferenceApi("openai-completions");
	try {
		reloadOmniProvider({ registerProvider } as never, agentHome, { serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" });
	} finally {
		setInferenceApi("openai-responses");
	}

	const [, registration] = registerProvider.mock.calls[0];
	expect(registration.api).toBe("openai-completions");
	expect(registration.models[0].api).toBe("openai-completions");
	expect(registration.models[0].omitMaxOutputTokens).toBe(true);
});

it("rewrites unsupported provider request fields from catalog capabilities", () => {
	const payload = {
		model: "openai/gpt-5",
		max_output_tokens: 128_000,
		max_tokens: 128_000,
		max_completion_tokens: 128_000,
		tools: [{ type: "function" }],
		tool_choice: "required",
		parallel_tool_calls: true,
	};

	const rewritten = transformProviderPayload(payload, { provider: "omni", omitMaxOutputTokens: true, supportsTools: false }, "omni");

	expect(rewritten).toEqual({ model: "openai/gpt-5" });
	expect(payload.max_output_tokens).toBe(128_000);
	expect(transformProviderPayload(payload, { provider: "other" }, "omni")).toBe(payload);
});

it("persists the configured API key so hosts can authenticate on key-required gateways", async () => {
	fetchStub.mockImplementation(async (input) => {
		const url = String(input);
		const body = url.endsWith("/v1/models")
			? { data: [{ id: "openai/gpt-5", name: "GPT-5" }] }
			: { openai: { "gpt-5": { input: 1, output: 2 } } };
		return new Response(JSON.stringify(body), { status: 200 });
	});

	const agentHome = mkdtempSync(join(tmpdir(), "pi-omni-provider-"));
	saveConfig(agentHome, { serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" });
	const registerProvider = vi.fn();
	await registerOmniProvider(
		{ registerProvider } as never,
		agentHome,
		{ serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" },
		{ onlyShowUsableModels: false, showGlobalRoutingModels: false, includeModels: [], excludeModels: [], syncOnStartup: true, modelCacheTtlMinutes: 60, autoSyncIntervalSeconds: 300, showGatewayTokensPerSecond: true, lastSuccessfulSyncAt: 0, onUnreachable: "none", fallbackModel: "", serverUrl: "http://localhost:20128", providerName: "omni", apiKey: "secret" },
	);

	const persisted = JSON.parse(readFileSync(join(agentHome, "models.json"), "utf8"));
	expect(persisted.providers.omni.models[0].maxTokens).toBeUndefined();
	expect(persisted.providers.omni.models[0].omitMaxOutputTokens).toBe(true);
	expect(persisted.providers.omni.auth).toBe("apiKey");
	expect(persisted.providers.omni.apiKey).toBe("secret");
	expect(registerProvider).toHaveBeenCalledWith("omni", expect.objectContaining({ apiKey: "secret" }));
});

it("keeps the persisted provider keyless when no API key is configured", async () => {
	fetchStub.mockImplementation(async (input) => {
		const url = String(input);
		const body = url.endsWith("/v1/models")
			? { data: [{ id: "openai/gpt-5", name: "GPT-5" }] }
			: { openai: { "gpt-5": { input: 1, output: 2 } } };
		return new Response(JSON.stringify(body), { status: 200 });
	});

	const agentHome = mkdtempSync(join(tmpdir(), "pi-omni-provider-"));
	const registerProvider = vi.fn();
	await registerOmniProvider(
		{ registerProvider } as never,
		agentHome,
		{ serverUrl: "http://localhost:20128", apiKey: "", providerName: "omni" },
		{ onlyShowUsableModels: false, showGlobalRoutingModels: false, includeModels: [], excludeModels: [], syncOnStartup: true, modelCacheTtlMinutes: 60, autoSyncIntervalSeconds: 300, showGatewayTokensPerSecond: true, lastSuccessfulSyncAt: 0, onUnreachable: "none", fallbackModel: "", serverUrl: "http://localhost:20128", providerName: "omni", apiKey: "" },
	);

	const persisted = JSON.parse(readFileSync(join(agentHome, "models.json"), "utf8"));
	expect(persisted.providers.omni.auth).toBe("none");
	expect(persisted.providers.omni.apiKey).toBeUndefined();
	expect(registerProvider).toHaveBeenCalledWith("omni", expect.objectContaining({ apiKey: "omniroute-public" }));
});

it.each([
	["pi", ""], ["pi", "saved-key"], ["omp", ""], ["omp", "saved-key"],
] as const)("keeps environment-only keys out of the %s catalog with saved key %j", async (host, apiKey) => {
	setHost(host);
	vi.stubEnv("OMNIROUTE_API_KEY", "environment-secret");
	vi.stubEnv("OMNIROUTE_PROVIDER_NAME", "omni");
	vi.stubEnv("OMNIROUTE_URL", "http://localhost:20128");
	fetchStub.mockImplementation(async (input) => {
		const url = String(input);
		const body = url.endsWith("/v1/models")
			? { data: [{ id: "openai/gpt-5", name: "GPT-5" }] }
			: { openai: { "gpt-5": { input: 1, output: 2 } } };
		return new Response(JSON.stringify(body), { status: 200 });
	});

	const agentHome = mkdtempSync(join(tmpdir(), "pi-omni-provider-"));
	saveConfig(agentHome, { serverUrl: "http://localhost:20128", apiKey, providerName: "omni" });
	writeFileSync(modelsPath(agentHome, host), JSON.stringify({ providers: { omni: { apiKey: "old-key", auth: "apiKey" } } }));
	const registerProvider = vi.fn();
	await registerOmniProvider(
		{ registerProvider } as never,
		agentHome,
		loadConfig(agentHome),
		{ ...loadSettings(agentHome), onlyShowUsableModels: false, showGlobalRoutingModels: false },
	);

	const models = readFileSync(modelsPath(agentHome, host), "utf8");
	const settings = readFileSync(settingsPath(agentHome), "utf8");
	expect(models).not.toContain("environment-secret");
	expect(settings).not.toContain("environment-secret");
	expect(JSON.parse(settings).apiKey).toBe(apiKey);
	const provider = parse(models).providers.omni;
	expect(provider.auth).toBe(apiKey ? "apiKey" : "none");
	expect(provider.apiKey).toBe(apiKey || undefined);
	expect(fetchStub).toHaveBeenCalledWith("http://localhost:20128/v1/models", expect.objectContaining({
		headers: expect.objectContaining({ Authorization: "Bearer environment-secret" }),
	}));
	expect(registerProvider).toHaveBeenCalledWith("omni", expect.objectContaining({ apiKey: "environment-secret" }));
});

it.each(["pi", "omp"] as const)("does not replace the %s catalog when discovery rejects the environment key", async (host) => {
	setHost(host);
	vi.stubEnv("OMNIROUTE_API_KEY", "invalid-key");
	fetchStub.mockImplementation(async () => new Response(null, { status: 401 }));
	const agentHome = mkdtempSync(join(tmpdir(), "pi-omni-provider-"));
	saveConfig(agentHome, { serverUrl: "http://localhost:20128", apiKey: "", providerName: "omni" });
	const registerProvider = vi.fn();
	const original = '{"providers":{"other":{"models":[]}}}';
	const path = modelsPath(agentHome, host);
	writeFileSync(path, original);
	await expect(registerOmniProvider({ registerProvider } as never, agentHome, loadConfig(agentHome), loadSettings(agentHome)))
		.rejects.toMatchObject({ status: 401 });
	expect(registerProvider).not.toHaveBeenCalled();
	expect(readFileSync(path, "utf8")).toBe(original);
	expect(loadSettings(agentHome).apiKey).toBe("");
});

it("filters disabled and unusable provider models when enabled-only is active", () => {
	const settings = { onlyShowUsableModels: true, showGlobalRoutingModels: true, includeModels: [], excludeModels: [] };
	const usable = new Set(["openai"]);

	expect(shouldIncludeModel({ id: "openai/gpt-5", enabled: true }, settings, usable)).toBe(true);
	expect(shouldIncludeModel({ id: "claude/sonnet" }, settings, usable)).toBe(false);
	expect(shouldIncludeModel({ id: "openai/gpt-5", enabled: false }, settings, usable)).toBe(false);
	expect(
		shouldIncludeModel(
			{ id: "claude/sonnet", enabled: false },
			{ onlyShowUsableModels: false, showGlobalRoutingModels: true, includeModels: [], excludeModels: [] },
			usable,
		),
	).toBe(true);
});

it("strict usable filtering rejects models when verification is unavailable", () => {
	const settings = { onlyShowUsableModels: true, showGlobalRoutingModels: true, includeModels: [], excludeModels: [] };
	expect(shouldIncludeModel({ id: "claude/sonnet" }, settings)).toBe(false);
});

it("recognizes every global routing model by namespace", () => {
	expect(isGlobalRoutingModel("auto")).toBe(true);
	expect(isGlobalRoutingModel("auto/lkgp")).toBe(true);
	expect(isGlobalRoutingModel("auto/future-route")).toBe(true);
	expect(isGlobalRoutingModel("openai/auto")).toBe(false);
});

it("hides advertised auto models independently of catalog filtering", () => {
	const hidden = { onlyShowUsableModels: false, showGlobalRoutingModels: false, includeModels: [], excludeModels: [] };
	const shown = { onlyShowUsableModels: false, showGlobalRoutingModels: true, includeModels: [], excludeModels: [] };

	expect(shouldIncludeModel({ id: "auto" }, hidden)).toBe(false);
	expect(shouldIncludeModel({ id: "auto/lkgp" }, hidden)).toBe(false);
	expect(shouldIncludeModel({ id: "openai/gpt-5" }, hidden)).toBe(true);
	expect(shouldIncludeModel({ id: "auto" }, shown)).toBe(true);
	expect(shouldIncludeModel({ id: "auto/lkgp" }, shown)).toBe(true);
});

it("applies include then exclude glob filters", () => {
	const settings = {
		onlyShowUsableModels: false,
		showGlobalRoutingModels: true,
		includeModels: ["openai/*", "google/gemini-?"],
		excludeModels: ["*/deprecated-*"],
	};

	expect(globMatches("openai/gpt-5", "openai/*")).toBe(true);
	expect(globMatches("google/gemini-2", "google/gemini-?")).toBe(true);
	expect(globMatches("openai/gpt.5+mini", "openai/gpt.5+*")).toBe(true);
	expect(globMatches("prefix/openai/gpt-5", "openai/*")).toBe(false);
	expect(shouldIncludeModel({ id: "openai/gpt-5" }, settings)).toBe(true);
	expect(shouldIncludeModel({ id: "claude/sonnet" }, settings)).toBe(false);
	expect(shouldIncludeModel({ id: "openai/deprecated-old" }, settings)).toBe(false);
});

it("maps OmniRoute pricing directly to Pi per-million costs", () => {
	expect(modelCost({ input: 3, output: 15, cached: 0.3, cache_creation: 3.75 })).toEqual({
		input: 3,
		output: 15,
		cacheRead: 0.3,
		cacheWrite: 3.75,
		tiers: [],
	});
	expect(modelCost({ cacheRead: 1, cacheWrite: 2 })).toMatchObject({ cacheRead: 1, cacheWrite: 2 });
	expect(modelCost({ input: Number.NaN, output: Number.POSITIVE_INFINITY })).toMatchObject({ input: 0, output: 0 });
});

it("detects stale and fresh startup sync timestamps from settings", () => {
	expect(isSyncStale({ lastSuccessfulSyncAt: 0, modelCacheTtlMinutes: 60 }, 1_000_000)).toBe(true);
	expect(isSyncStale({ lastSuccessfulSyncAt: 900_000, modelCacheTtlMinutes: 60 }, 1_000_000)).toBe(false);
	expect(isSyncStale({ lastSuccessfulSyncAt: 1_000_000, modelCacheTtlMinutes: 0 }, 1_000_000)).toBe(true);
	expect(isSyncStale({ lastSuccessfulSyncAt: 1_000_000, modelCacheTtlMinutes: 1 }, 1_060_000)).toBe(true);
});

it("maps active canonical providers to pricing aliases", () => {
	const aliases = usableProviderAliases(
		[
			{ provider: "anthropic", isActive: true, testStatus: "active" },
			{ provider: "openai", isActive: false, testStatus: "active" },
			{ provider: "google", isActive: true, testStatus: "failed" },
		],
		[
			{ id: "anthropic", alias: "claude" },
			{ id: "openai", alias: "codex" },
		],
	);

	expect([...aliases].sort()).toEqual(["anthropic", "claude"]);
	expect([...usableProviderAliases([{ provider: "openai", isActive: true }], [])]).toEqual(["openai"]);
});

it("includes custom provider prefixes from connection specific data and pricing displayPrefix", () => {
	const aliases = usableProviderAliases(
		[
			{
				provider: "openai-compatible-chat-uuid-1",
				isActive: true,
				testStatus: "active",
				providerSpecificData: { prefix: "cosmoshub" },
			},
			{
				provider: "openai-compatible-chat-uuid-2",
				isActive: true,
				testStatus: "active",
			},
			{
				provider: "openai-compatible-chat-uuid-inactive",
				isActive: false,
				testStatus: "active",
				providerSpecificData: { prefix: "ignored-inactive" },
			},
			{
				provider: "openai-compatible-chat-uuid-failed",
				isActive: true,
				testStatus: "failed",
				providerSpecificData: { prefix: "ignored-failed" },
			},
		],
		[
			{
				id: "openai-compatible-chat-uuid-2",
				displayPrefix: "neuralwatt",
			},
			{
				id: "openai-compatible-chat-uuid-inactive",
				displayPrefix: "ignored-pricing-inactive",
			},
		],
	);

	expect(aliases.has("cosmoshub")).toBe(true);
	expect(aliases.has("neuralwatt")).toBe(true);
	expect(aliases.has("openai-compatible-chat-uuid-1")).toBe(true);
	expect(aliases.has("openai-compatible-chat-uuid-2")).toBe(true);
	expect(aliases.has("ignored-inactive")).toBe(false);
	expect(aliases.has("ignored-failed")).toBe(false);
	expect(aliases.has("ignored-pricing-inactive")).toBe(false);
});

it("includes models matching custom provider prefix or owned_by when onlyShowUsableModels is active", () => {
	const settings = { onlyShowUsableModels: true, showGlobalRoutingModels: true, includeModels: [], excludeModels: [] };
	const usable = new Set(["openai", "cosmoshub"]);

	expect(shouldIncludeModel({ id: "cosmoshub/qwen-3.7-max", enabled: true }, settings, usable)).toBe(true);
	expect(shouldIncludeModel({ id: "unknown-prefix/model", owned_by: "cosmoshub", enabled: true }, settings, usable)).toBe(true);
	expect(shouldIncludeModel({ id: "unregistered/model", enabled: true }, settings, usable)).toBe(false);
});


it("syncs and reloads Astra's Codex input budget instead of its advertised maximum", async () => {
	setHost("omp");
	const agentHome = mkdtempSync(join(tmpdir(), "omp-omni-provider-"));
	const config = { serverUrl: "http://localhost:20128", apiKey: "", providerName: "omni" };
	const astra = {
		id: "codex/gpt-6.3-astra", owned_by: "codex", context_length: 872000,
		context_window: 272000, max_context_window: 872000, max_input_tokens: 272000, max_output_tokens: 128000,
	};
	fetchStub.mockImplementation(async (input) => Response.json(String(input).endsWith("/v1/models") ? { data: [astra] } : {}));
	const registerProvider = vi.fn();
	const settings = { ...loadSettings(agentHome), onlyShowUsableModels: false, showGlobalRoutingModels: false };
	await registerOmniProvider({ registerProvider } as never, agentHome, config, settings);
	const expected = { id: astra.id, contextWindow: 272000, maxTokens: 128000 };
	expect(registerProvider.mock.calls[0][1].models[0]).toMatchObject(expected);
	registerProvider.mockClear();
	reloadOmniProvider({ registerProvider } as never, agentHome, config);
	expect(registerProvider.mock.calls[0][1].models[0]).toMatchObject(expected);
});

it("honors Codex input overrides, window bounds and fallbacks without clamping other providers", async () => {
	const data = [
		{ id: "cx/raised", context_length: 872000, context_window: 272000, max_input_tokens: 400000 },
		{ id: "custom/native", owned_by: "codex", context_length: 872000, context_window: "272000", max_input_tokens: 0 },
		{ id: "codex/bounded", context_length: 200000, max_input_tokens: 300000 },
		{ id: "codex/maximum", max_context_window: 500000, max_input_tokens: 600000 },
		{ id: "codex/legacy", context_length: 320000, context_window: -1 },
		{ id: "openai/gpt-6.3-astra", context_length: 1050000, max_input_tokens: 872000 },
	];
	fetchStub.mockImplementation(async (input) => Response.json(String(input).endsWith("/v1/models") ? { data } : {}));
	const settings = loadSettings(mkdtempSync(join(tmpdir(), "pi-omni-provider-")));
	const config = { serverUrl: "http://localhost:20128", apiKey: "", providerName: "omni" };
	const models = await discoverModels(config, { ...settings, onlyShowUsableModels: false, showGlobalRoutingModels: false });
	expect(Object.fromEntries(models.map((model) => [model.id, model.contextWindow]))).toEqual({
		"cx/raised": 400000, "custom/native": 272000, "codex/bounded": 200000,
		"codex/maximum": 500000, "codex/legacy": 320000, "openai/gpt-6.3-astra": 1050000,
	});
});

it("maps vision capabilities, limits, and pricing from the catalog", async () => {
	fetchStub.mockImplementation(async (input) => {
		const url = String(input);
		if (url.endsWith("/v1/models")) {
			return new Response(JSON.stringify({
				data: [
					{ id: "openai/gpt-vision", name: "Vision", capabilities: { vision: true, tool_calling: true }, effort_tiers: ["low", "high"], context_length: 200000, max_output_tokens: 64000 },
					{ id: "codex/gpt-6.1-sol", name: "Sol", capabilities: { effort_tiers: ["low", "medium", "high", "xhigh", "max", "ultra"] } },
					{ id: "legacy/reasoning", name: "Legacy", effort_tiers: ["none", "low"] },
					{ id: "google/audio-only", name: "Audio", type: "audio" },
				],
			}), { status: 200 });
		}
		if (url.includes("/api/pricing")) {
			return new Response(JSON.stringify({ openai: { "gpt-vision": { input: 5, output: 15 } } }), { status: 200 });
		}
		return new Response("{}", { status: 200 });
	});
	const { discoverModels } = await import("../src/provider.ts");
	const models = await discoverModels(
		{ serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" },
		{ onlyShowUsableModels: false, showGlobalRoutingModels: false, includeModels: [], excludeModels: [], syncOnStartup: true, modelCacheTtlMinutes: 60, autoSyncIntervalSeconds: 300, showGatewayTokensPerSecond: true, lastSuccessfulSyncAt: 0, onUnreachable: "none", fallbackModel: "", serverUrl: "http://localhost:20128", providerName: "omni", apiKey: "secret" },
	);
	const vision = models.find((model) => model.id === "openai/gpt-vision");
	const sol = models.find((model) => model.id === "codex/gpt-6.1-sol");
	const legacy = models.find((model) => model.id === "legacy/reasoning");
	expect(vision?.input).toEqual(["text", "image"]);
	expect(vision?.supportsTools).toBe(true);
	expect(vision?.thinking?.efforts).toEqual(["low", "high"]);
	expect(vision?.thinkingLevelMap).toEqual({ low: "low", high: "high" });
	expect(sol?.thinkingLevelMap).toEqual({ low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max", ultra: "ultra" });
	expect(legacy?.thinkingLevelMap).toEqual({ off: "none", low: "low" });
	expect(vision?.contextWindow).toBe(200000);
	expect(vision?.maxTokens).toBe(64000);
	expect(vision?.cost.input).toBe(5);
	expect(models.some((model) => model.id === "google/audio-only")).toBe(false);
});

it("normalizes every visual capability into text and image inputs", async () => {
	fetchStub.mockImplementation(async (input) => {
		const url = String(input);
		if (url.endsWith("/v1/models")) {
			return new Response(JSON.stringify({
				data: [
					{ id: "image-only", input_modalities: ["image"] },
					{ id: "attachment-capability", capabilities: { attachment: true } },
					{ id: "pdf-capability", capabilities: { pdf: true } },
					{ id: "video-capability", capabilities: { video: true } },
					{ id: "pdf-type", type: "pdf" },
				],
			}), { status: 200 });
		}
		return new Response("{}", { status: 200 });
	});
	const { discoverModels } = await import("../src/provider.ts");
	const models = await discoverModels(
		{ serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" },
		{ onlyShowUsableModels: false, showGlobalRoutingModels: false, includeModels: [], excludeModels: [], syncOnStartup: true, modelCacheTtlMinutes: 60, autoSyncIntervalSeconds: 300, showGatewayTokensPerSecond: true, lastSuccessfulSyncAt: 0, onUnreachable: "none", fallbackModel: "", serverUrl: "http://localhost:20128", providerName: "omni", apiKey: "secret" },
	);

	for (const id of ["image-only", "attachment-capability", "pdf-capability", "video-capability"]) {
		expect(models.find((model) => model.id === id)?.input).toEqual(["text", "image"]);
	}
	expect(models.some((model) => model.id === "pdf-type")).toBe(false);
});

it("keeps advertised models when usable-provider verification fails", async () => {
	fetchStub.mockImplementation(async (input) => {
		const url = String(input);
		if (url.endsWith("/v1/models")) {
			return new Response(JSON.stringify({ data: [{ id: "openai/gpt-5", name: "GPT-5" }] }), { status: 200 });
		}
		return new Response("nope", { status: 403 });
	});
	const { discoverModels } = await import("../src/provider.ts");
	const models = await discoverModels(
		{ serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" },
		{ onlyShowUsableModels: true, showGlobalRoutingModels: false, includeModels: [], excludeModels: [], syncOnStartup: true, modelCacheTtlMinutes: 60, autoSyncIntervalSeconds: 300, showGatewayTokensPerSecond: true, lastSuccessfulSyncAt: 0, onUnreachable: "none", fallbackModel: "", serverUrl: "http://localhost:20128", providerName: "omni", apiKey: "secret" },
	);
	const model = models.find((entry) => entry.id === "openai/gpt-5");
	expect(model).toBeDefined();
	expect(model?.omitMaxOutputTokens).toBe(true);
	expect(model?.compat?.supportsMaxOutputTokens).toBe(false);
	expect(model?.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tiers: [] });
});

it("discovers models from custom providers with custom prefix when onlyShowUsableModels is true", async () => {
	fetchStub.mockImplementation(async (input) => {
		const url = String(input);
		if (url.endsWith("/v1/models")) {
			return new Response(JSON.stringify({
				data: [
					{ id: "cosmoshub/qwen-3.7-max", name: "Qwen 3.7 Max" },
					{ id: "unusable/some-model", name: "Unusable" },
				],
			}), { status: 200 });
		}
		if (url.includes("/api/providers")) {
			return new Response(JSON.stringify({
				connections: [
					{
						provider: "openai-compatible-chat-uuid-1",
						isActive: true,
						testStatus: "active",
						providerSpecificData: { prefix: "cosmoshub" },
					},
				],
			}), { status: 200 });
		}
		if (url.includes("/api/pricing/models")) {
			return new Response(JSON.stringify({}), { status: 200 });
		}
		if (url.includes("/api/pricing")) {
			return new Response(JSON.stringify({}), { status: 200 });
		}
		return new Response("{}", { status: 200 });
	});

	const { discoverModels } = await import("../src/provider.ts");
	const models = await discoverModels(
		{ serverUrl: "http://localhost:20128", apiKey: "secret", providerName: "omni" },
		{ onlyShowUsableModels: true, showGlobalRoutingModels: false, includeModels: [], excludeModels: [], syncOnStartup: true, modelCacheTtlMinutes: 60, autoSyncIntervalSeconds: 300, showGatewayTokensPerSecond: true, lastSuccessfulSyncAt: 0, onUnreachable: "none", fallbackModel: "", serverUrl: "http://localhost:20128", providerName: "omni", apiKey: "secret" },
	);

	expect(models.some((model) => model.id === "cosmoshub/qwen-3.7-max")).toBe(true);
	expect(models.some((model) => model.id === "unusable/some-model")).toBe(false);
});
