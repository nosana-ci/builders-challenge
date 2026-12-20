/** Pi model provider backed by the LLM deployments that are online in the user's Nosana account. */
import type {
	Api,
	AssistantMessage,
	AssistantMessageEventStream,
	Model,
	Provider,
	SimpleStreamOptions,
	TranscriptContext,
} from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream, openAICompletionsApi } from "@earendil-works/pi-ai/compat";
import { type Deployment, type JobDefinition, NosanaApi } from "./api.ts";
import { endpointKeys, ollamaContext, usesOllama } from "./catalog.ts";
import { createNosanaOAuth } from "./oauth.ts";

export const PROVIDER_ID = "nosana";

type ChatModel = Model<"openai-completions">;

/** Where a model runs, and the key its own server expects (not the Nosana credential). */
export interface Route {
	deploymentId: string;
	baseUrl: string;
	key: string | undefined;
}

interface ServedModel {
	id: string;
	owned_by?: string;
	max_model_len?: number; // vLLM
	context_length?: number; // Basalt
	meta?: { n_ctx?: number } | null; // llama.cpp, Basalt
	architecture?: { input_modalities?: string[] };
	reasoning?: { supported_efforts?: string[] };
}

interface OllamaDetails {
	capabilities?: string[];
	context?: number;
}

const PROBE_TIMEOUT_MS = 8_000;

async function probe<T>(url: string, key: string | undefined, signal: AbortSignal, body?: unknown) {
	const response = await fetch(url, {
		method: body ? "POST" : "GET",
		headers: {
			...(key && { authorization: `Bearer ${key}` }),
			...(body ? { "content-type": "application/json" } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
		redirect: "error",
		signal: AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]),
	});
	const data = response.ok ? ((await response.json().catch(() => undefined)) as T | undefined) : undefined;
	return { status: response.status, data };
}

/** List the models behind one endpoint. Tries the job's own keys only when the server asks for one. */
async function servedModels(
	url: string,
	job: JobDefinition,
	signal: AbortSignal,
): Promise<{ models: ServedModel[]; key: string | undefined } | undefined> {
	for (const key of [undefined, ...endpointKeys(job)]) {
		const { status, data } = await probe<{ data?: ServedModel[] }>(`${url}/v1/models`, key, signal);
		if (status === 401 || status === 403) continue;
		const models = Array.isArray(data?.data) ? data.data.filter((m) => typeof m?.id === "string") : [];
		return models.length > 0 ? { models, key } : undefined;
	}
	return undefined;
}

async function ollamaDetails(url: string, model: string, job: JobDefinition, signal: AbortSignal): Promise<OllamaDetails> {
	const show = await probe<{ capabilities?: string[] }>(`${url}/api/show`, undefined, signal, { model }).catch(
		() => undefined,
	);
	return { capabilities: show?.data?.capabilities, context: ollamaContext(job) ?? 4096 };
}

export function toPiModel(served: ServedModel, baseUrl: string, ollama?: OllamaDetails): ChatModel {
	const contextWindow =
		ollama?.context ?? served.max_model_len ?? served.context_length ?? served.meta?.n_ctx ?? 32_768;
	const vision =
		ollama?.capabilities?.includes("vision") || served.architecture?.input_modalities?.includes("image") || false;
	const efforts = ollama?.capabilities?.includes("thinking")
		? ["none", "low", "medium", "high"]
		: (served.reasoning?.supported_efforts ?? []);
	const effort = (name: string) => (efforts.includes(name) ? name : null);

	return {
		id: served.id,
		name: served.id,
		api: "openai-completions",
		provider: PROVIDER_ID,
		baseUrl,
		reasoning: efforts.length > 0,
		...(efforts.length > 0 && {
			thinkingLevelMap: {
				off: effort("none"),
				minimal: effort("minimal"),
				low: effort("low"),
				medium: effort("medium"),
				high: effort("high"),
				xhigh: effort("xhigh") ?? effort("max"),
			},
		}),
		input: vision ? ["text", "image"] : ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, // You pay per GPU hour, not per token.
		contextWindow,
		maxTokens: Math.min(32_768, Math.floor(contextWindow / 2)),
		compat: {
			supportsStore: false,
			supportsDeveloperRole: false,
			supportsStrictMode: false,
			supportsUsageInStreaming: true,
			supportsReasoningEffort: efforts.length > 0,
			maxTokensField: "max_tokens",
		},
	};
}

export function createNosanaProvider(options: { onActivity: (deploymentId: string) => void; apiUrl?: string }) {
	let models: ChatModel[] = [];
	let routes = new Map<string, Route>();
	const jobs = new Map<string, JobDefinition>();

	async function jobOf(api: NosanaApi, deployment: Deployment, signal: AbortSignal) {
		const cacheKey = `${deployment.id}:${deployment.active_revision}`;
		let job = jobs.get(cacheKey);
		if (!job) {
			job = await api.activeJobDefinition(deployment, signal);
			if (job) jobs.set(cacheKey, job);
		}
		return job;
	}

	async function discover(api: NosanaApi, signal: AbortSignal) {
		const running = (await api.deployments("RUNNING", signal)).filter((d) => d.endpoints.some((e) => e.online));
		const found = await Promise.all(
			running.map(async (deployment) => {
				const job = await jobOf(api, deployment, signal).catch(() => undefined);
				if (!job) return [];
				const perEndpoint = await Promise.all(
					deployment.endpoints
						.filter((endpoint) => endpoint.online)
						.map(async ({ url }) => {
							const served = await servedModels(url, job, signal).catch(() => undefined);
							return Promise.all(
								(served?.models ?? []).map(async (model) => {
									const ollama = usesOllama(job) ? await ollamaDetails(url, model.id, job, signal) : undefined;
									const route = { deploymentId: deployment.id, baseUrl: `${url}/v1`, key: served?.key };
									return { model: toPiModel(model, route.baseUrl, ollama), route };
								}),
							);
						}),
				);
				return perEndpoint.flat();
			}),
		);
		signal.throwIfAborted();

		const nextRoutes = new Map<string, Route>();
		const nextModels: ChatModel[] = [];
		for (const { model, route } of found.flat()) {
			// The same model can run in two deployments; tell them apart by deployment ID.
			const id = nextRoutes.has(model.id) ? `${model.id}@${route.deploymentId.slice(0, 6)}` : model.id;
			if (nextRoutes.has(id)) continue;
			nextRoutes.set(id, route);
			nextModels.push({ ...model, id, name: id });
		}
		return { models: nextModels, routes: nextRoutes };
	}

	const apiFor = (token: string) => new NosanaApi(async () => token, options.apiUrl);

	async function routeFor(model: Model<Api>, token: string | undefined, signal: AbortSignal): Promise<Route> {
		let route = routes.get(model.id);
		if (!route && token) {
			// The model came from the stored list of an earlier run; look up where it runs now.
			const fresh = await discover(apiFor(token), signal);
			({ models, routes } = fresh);
			route = routes.get(model.id);
		}
		if (!route) {
			throw new Error(`${model.id} is not online on Nosana. Start it with /nosana deploy, or pick another model.`);
		}
		return route;
	}

	/**
	 * The endpoint is a container on somebody else's machine. Pi hands us the Nosana credential as `apiKey`;
	 * it must never reach that machine, so it is replaced by the endpoint's own key (or a dummy).
	 */
	function run(
		model: Model<Api>,
		streamOptions: SimpleStreamOptions | undefined,
		start: (model: ChatModel, options: SimpleStreamOptions) => AssistantMessageEventStream,
	): AssistantMessageEventStream {
		const outer = createAssistantMessageEventStream();
		(async () => {
			const signal = streamOptions?.signal ?? new AbortController().signal;
			const route = await routeFor(model, streamOptions?.apiKey, signal);
			const headers = Object.fromEntries(
				Object.entries(streamOptions?.headers ?? {}).filter(([name]) => name.toLowerCase() !== "authorization"),
			);
			const servedId = model.id.replace(`@${route.deploymentId.slice(0, 6)}`, "");
			const target = { ...model, id: servedId, baseUrl: route.baseUrl } as ChatModel;
			options.onActivity(route.deploymentId);
			for await (const event of start(target, { ...streamOptions, headers, apiKey: route.key ?? "none" })) {
				options.onActivity(route.deploymentId);
				const message = event.type === "done" ? event.message : event.type === "error" ? event.error : event.partial;
				message.model = model.id; // Keep Pi's ID when it differs from the served name.
				outer.push(event);
			}
			outer.end();
		})().catch((error: unknown) => {
			const aborted = streamOptions?.signal?.aborted === true;
			const message: AssistantMessage = {
				role: "assistant",
				content: [],
				api: model.api,
				provider: model.provider,
				model: model.id,
				usage: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 0,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
				stopReason: aborted ? "aborted" : "error",
				errorMessage: error instanceof Error ? error.message : String(error),
				timestamp: Date.now(),
			};
			outer.push({ type: "error", reason: aborted ? "aborted" : "error", error: message });
			outer.end();
		});
		return outer;
	}

	/**
	 * Ollama reports healthy before the model is in GPU memory; the first request loads it, which can take
	 * minutes. Make that request here, so the user's first message does not hang.
	 */
	async function warmUp(modelId: string, signal: AbortSignal): Promise<void> {
		const route = routes.get(modelId);
		if (!route) return;
		const response = await fetch(`${route.baseUrl}/chat/completions`, {
			method: "POST",
			headers: { "content-type": "application/json", ...(route.key && { authorization: `Bearer ${route.key}` }) },
			body: JSON.stringify({
				model: modelId.replace(`@${route.deploymentId.slice(0, 6)}`, ""),
				messages: [{ role: "user", content: "hi" }],
				max_tokens: 1,
			}),
			redirect: "error",
			signal: AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]),
		});
		await response.arrayBuffer();
		if (!response.ok) throw new Error(`the model answered with HTTP ${response.status}`);
	}

	const openai = openAICompletionsApi();
	const provider: Provider = {
		id: PROVIDER_ID,
		name: "Nosana",
		auth: {
			oauth: createNosanaOAuth(),
			apiKey: {
				name: "Nosana API key",
				async login(interaction) {
					const key = (await interaction.prompt({ type: "secret", message: "Nosana API key (nos_...)" })).trim();
					await new NosanaApi(async () => key, options.apiUrl).availableCredits(interaction.signal);
					return { type: "api_key", key };
				},
				async resolve({ ctx, credential }) {
					const key = credential?.key ?? (await ctx.env("NOSANA_API_KEY"));
					if (!key) return undefined;
					return { auth: { apiKey: key }, source: credential?.key ? "stored API key" : "NOSANA_API_KEY" };
				},
			},
		},
		getModels: () => models,
		async refreshModels(context) {
			if (context.stored) {
				const stored = context.stored.models.filter(
					(model): model is ChatModel => model.provider === PROVIDER_ID && "api" in model && model.api === "openai-completions",
				);
				if (models.length === 0 && !(await context.publish({ update: () => void (models = stored) }))) return;
			}
			if (!context.allowNetwork || context.signal.aborted) return;
			const token =
				context.credential?.type === "oauth"
					? context.credential.access
					: (context.credential?.key ?? process.env.NOSANA_API_KEY);
			if (!token) return;
			const fresh = await discover(apiFor(token), context.signal);
			await context.publish({
				persist: { models: fresh.models, checkedAt: Date.now() },
				update: () => void ({ models, routes } = fresh),
			});
		},
		stream: (model, context: TranscriptContext, streamOptions) =>
			run(model, streamOptions as SimpleStreamOptions | undefined, (target, o) => openai.stream(target, context, o)),
		streamSimple: (model, context, streamOptions) =>
			run(model, streamOptions, (target, o) => openai.streamSimple(target, context, o)),
	};

	return {
		provider,
		warmUp,
		modelsOf: (deploymentId: string) => models.filter((m) => routes.get(m.id)?.deploymentId === deploymentId),
		routeOf: (modelId: string) => routes.get(modelId),
	};
}
