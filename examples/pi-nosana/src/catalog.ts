/** Pure helpers for templates, GPU markets and job definitions. */
import { randomBytes } from "node:crypto";
import type { JobDefinition, Market, Template } from "./api.ts";

/** Ollama's own default can be as low as 4K, which cuts off an agent's system prompt without an error. */
export const DEFAULT_OLLAMA_CONTEXT = 32_768;

export interface Gpu {
	address: string;
	slug: string;
	name: string;
	vramGb: number | undefined;
	usdPerHour: number;
	/** Hosts ready to start right now. */
	idle: number;
}

const tags = (template: Template) => (template.category ?? "").split("|").map((tag) => tag.trim());

const images = (job: JobDefinition) => job.ops.map((op) => op.args.image ?? "");

/** Templates that serve a chat model over an API, so Pi can run on them. */
export function isChatTemplate(template: Template): boolean {
	const job = template.jobDefinition;
	if (!job) return false;
	const has = new Set(tags(template));
	return has.has("LLM") && has.has("API") && !images(job).some((image) => image.includes("open-webui"));
}

export function templateVramGb(template: Template): number | undefined {
	return template.vram_requirement ? template.vram_requirement / 1024 : undefined;
}

export function buildGpus(
	markets: Market[],
	prices: { address: string; usd_reward_per_hour: number | null }[],
	queued: { marketAddress: string }[],
): Gpu[] {
	const price = new Map(prices.map((p) => [p.address, p.usd_reward_per_hour]));
	const idle = new Map<string, number>();
	for (const node of queued) idle.set(node.marketAddress, (idle.get(node.marketAddress) ?? 0) + 1);
	// Nosana only publishes prices for premium markets, so community markets drop out here.
	return markets
		.filter((m) => !m.client && !/reserved/i.test(m.slug + m.name) && price.get(m.address))
		.map((m) => ({
			address: m.address,
			slug: m.slug,
			name: m.name,
			vramGb: Number.parseFloat(m.metadata?.find((x) => x.key === "vram")?.value ?? "") || undefined,
			usdPerHour: price.get(m.address) as number,
			idle: idle.get(m.address) ?? 0,
		}));
}

/** GPUs that fit, best first: available now, then cheapest. */
export function gpusFor(gpus: Gpu[], need: { vramGb?: number; job: JobDefinition }): Gpu[] {
	// Basalt's images only run on Blackwell cards.
	const blackwellOnly = images(need.job).some((image) => image.includes("blackwell"));
	return gpus
		.filter((gpu) => need.vramGb === undefined || (gpu.vramGb !== undefined && gpu.vramGb >= need.vramGb))
		.filter((gpu) => !blackwellOnly || /50[789]0|pro-?6000/i.test(gpu.slug))
		.sort((a, b) => Number(b.idle > 0) - Number(a.idle > 0) || a.usdPerHour - b.usdPerHour);
}

/** Copy a template's job definition and make it ready for an agent to use. */
export function prepareJob(job: JobDefinition, options: { contextLength?: number } = {}): JobDefinition {
	const copy = structuredClone(job);
	const variables = copy.global?.variables;
	for (const name of Object.keys(variables ?? {})) {
		// Templates ship a public placeholder such as "change-me"; never deploy with that.
		if (variables && /API_KEY$/.test(name)) variables[name] = `pi-${randomBytes(24).toString("hex")}`;
	}
	for (const op of copy.ops) {
		if (!op.args.image?.includes("ollama/ollama")) continue;
		// Ollama unloads an idle model after 5 minutes, and loading it again can take minutes.
		op.args.env = { OLLAMA_KEEP_ALIVE: "-1", ...op.args.env };
		const current = op.args.env.OLLAMA_CONTEXT_LENGTH;
		if (options.contextLength || !current) {
			op.args.env = {
				...op.args.env,
				OLLAMA_CONTEXT_LENGTH: String(options.contextLength ?? DEFAULT_OLLAMA_CONTEXT),
			};
		}
	}
	return copy;
}

/** Fill in `%%global.variables.NAME%%`. */
function interpolate(value: string, job: JobDefinition): string {
	return value.replace(/%%global\.variables\.(\w+)%%/g, (match, name: string) => job.global?.variables?.[name] ?? match);
}

/** Keys the container may expect from its callers, most likely first. */
export function endpointKeys(job: JobDefinition): string[] {
	const keys: string[] = [];
	for (const op of job.ops) {
		const cmd = [op.args.entrypoint ?? [], op.args.cmd ?? []].flat().join(" ");
		const flag = /--api-key[=\s]+["']?([^\s"']+)/.exec(interpolate(cmd, job))?.[1];
		if (flag && !flag.startsWith("$")) keys.push(flag);
	}
	for (const op of job.ops) {
		for (const [name, value] of Object.entries(op.args.env ?? {})) {
			if (/API_KEY$/.test(name) && value) keys.push(interpolate(value, job));
		}
	}
	return [...new Set(keys)];
}

export function ollamaContext(job: JobDefinition): number | undefined {
	for (const op of job.ops) {
		const value = Number(interpolate(op.args.env?.OLLAMA_CONTEXT_LENGTH ?? "", job));
		if (value > 0) return value;
	}
	return undefined;
}

export const usesOllama = (job: JobDefinition) => images(job).some((image) => image.includes("ollama/ollama"));

export function usd(amount: number): string {
	return `$${amount.toFixed(amount < 0.1 && amount > 0 ? 3 : 2)}`;
}

export function describeGpu(gpu: Gpu): string {
	const vram = gpu.vramGb ? `${gpu.vramGb} GB` : "VRAM unknown";
	const supply = gpu.idle > 0 ? `${gpu.idle} free now` : "none free, will queue";
	return `${gpu.name} · ${vram} · ${usd(gpu.usdPerHour)}/h · ${supply}`;
}
