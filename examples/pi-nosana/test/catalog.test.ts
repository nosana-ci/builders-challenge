import assert from "node:assert/strict";
import { test } from "node:test";
import type { JobDefinition, Market } from "../src/api.ts";
import { buildGpus, endpointKeys, gpusFor, isChatTemplate, ollamaContext, prepareJob } from "../src/catalog.ts";

const job = (args: JobDefinition["ops"][0]["args"], variables?: Record<string, string>): JobDefinition => ({
	version: "0.1",
	type: "container",
	ops: [{ type: "container/run", id: "server", args }],
	...(variables && { global: { variables } }),
});

const market = (slug: string, type: Market["type"], vram?: string, extra: Partial<Market> = {}): Market => ({
	address: slug,
	slug,
	name: slug,
	type,
	metadata: vram ? [{ key: "vram", value: vram }] : [],
	...extra,
});

test("chat templates need both the LLM and API tags", () => {
	const t = (category: string, image = "ollama/ollama") => ({ id: "x", name: "x", category, jobDefinition: job({ image }) });
	assert.equal(isChatTemplate(t("Official|API|LLM|Ollama")), true);
	assert.equal(isChatTemplate(t("Official|API|Video Generation|vLLM")), false);
	assert.equal(isChatTemplate(t("Official|Web UI|API|LLM", "ghcr.io/open-webui/open-webui:ollama")), false);
	assert.equal(isChatTemplate({ ...t("API|LLM"), jobDefinition: null }), false);
});

test("markets: private, reserved and unpriced (community) are hidden", () => {
	const gpus = buildGpus(
		[
			market("nvidia-3060", "PREMIUM", "8GB"),
			market("nvidia-3060-community", "COMMUNITY"),
			market("secret-4090", "PREMIUM", "24GB", { client: true }),
			market("4090-reserved", "PREMIUM", "999GB"),
		],
		["nvidia-3060", "secret-4090", "4090-reserved"].map((address) => ({ address, usd_reward_per_hour: 0.05 })),
		[{ marketAddress: "nvidia-3060" }, { marketAddress: "nvidia-3060" }],
	);
	assert.deepEqual(gpus.map((g) => [g.slug, g.vramGb, g.idle]), [["nvidia-3060", 8, 2]]);
});

test("GPU choice: fits first, then free now, then cheapest; Basalt only on Blackwell", () => {
	const gpu = (slug: string, vramGb: number, usdPerHour: number, idle: number) => ({ address: slug, slug, name: slug, vramGb, usdPerHour, idle });
	const all = [gpu("nvidia-3060", 8, 0.04, 9), gpu("nvidia-3090", 24, 0.19, 0), gpu("nvidia-4090", 24, 0.4, 2), gpu("nvidia-5090", 32, 0.5, 1)];
	assert.deepEqual(gpusFor(all, { vramGb: 20, job: job({ image: "ollama/ollama" }) }).map((g) => g.slug), ["nvidia-4090", "nvidia-5090", "nvidia-3090"]);
	assert.deepEqual(gpusFor(all, { vramGb: 20, job: job({ image: "iphands/basalt-blackwell:x" }) }).map((g) => g.slug), ["nvidia-5090"]);
});

test("prepareJob sets an Ollama context, replaces placeholder keys, leaves the template alone", () => {
	const ollama = job({ image: "docker.io/ollama/ollama:0.35.1", env: null });
	assert.equal(ollamaContext(prepareJob(ollama)), 32768);
	assert.equal(ollamaContext(prepareJob(ollama, { contextLength: 65536 })), 65536);
	assert.equal(prepareJob(ollama).ops[0]?.args.env?.OLLAMA_KEEP_ALIVE, "-1");
	assert.equal(ollama.ops[0]?.args.env, null);

	const own = job({ image: "ollama/ollama", env: { OLLAMA_CONTEXT_LENGTH: "%%global.variables.CTX%%" } }, { CTX: "131072" });
	assert.equal(ollamaContext(prepareJob(own)), 131072);

	const llama = job({ image: "llama.cpp", cmd: ["--api-key", "%%global.variables.LLAMA_API_KEY%%"] }, { LLAMA_API_KEY: "change-me" });
	const [key] = endpointKeys(prepareJob(llama));
	assert.match(key ?? "", /^pi-[0-9a-f]{48}$/);
	assert.deepEqual(endpointKeys(llama), ["change-me"]);
});

test("endpointKeys reads flags and env in any command form", () => {
	assert.deepEqual(endpointKeys(job({ cmd: "serve --api-key=abc --port 80" })), ["abc"]);
	assert.deepEqual(endpointKeys(job({ cmd: ["-c", 'serve --api-key "$KEY"'], env: { MY_API_KEY: "k", OTHER: "x" } })), ["k"]);
});
