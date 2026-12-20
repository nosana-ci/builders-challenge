/**
 * pi-nosana: rent a GPU on Nosana from Pi, and run Pi on it.
 *
 *   /login nosana     sign in with your Nosana account
 *   /nosana           menu: deploy, status, use, logs, stop
 */
import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { type Deployment, type JobDefinition, NosanaApi, type Template } from "./api.ts";
import {
	buildGpus,
	describeGpu,
	type Gpu,
	gpusFor,
	isChatTemplate,
	prepareJob,
	templateVramGb,
	usd,
} from "./catalog.ts";
import { idleDeployments, type Managed, managedDeployments, waitUntilOnline } from "./lifecycle.ts";
import { createNosanaProvider, PROVIDER_ID } from "./provider.ts";

const HOURS = [1, 2, 4, 8];
const TICK_MS = 30_000;
const LOG_LINES = 60;

interface Plan {
	name: string;
	job: JobDefinition;
	gpu: Gpu;
	hours: number;
	servesModel: boolean;
	activate: boolean;
}

export default function nosana(pi: ExtensionAPI) {
	const managed = managedDeployments();
	let current: ExtensionContext | undefined;
	let timer: NodeJS.Timeout | undefined;
	let closing = new AbortController();

	const { provider, warmUp, modelsOf, routeOf } = createNosanaProvider({
		onActivity: (id) => {
			const entry = managed.get(id);
			if (entry) entry.lastActive = Date.now();
		},
	});
	pi.registerProvider(provider);

	pi.registerFlag("nosana-idle", {
		description: "Stop Nosana model deployments started by Pi after this many idle minutes (0 = never)",
		type: "string",
		default: "15",
	});
	pi.registerFlag("nosana-allow-deploy", {
		description: "Let the agent start paid Nosana deployments when Pi cannot ask (print and JSON mode)",
		type: "boolean",
		default: false,
	});

	// --- Shared helpers -----------------------------------------------------------------------------

	const apiFor = (ctx: ExtensionContext) =>
		new NosanaApi(async () => {
			const token = (await ctx.modelRegistry.getProviderAuth(PROVIDER_ID))?.auth.apiKey;
			if (!token) throw new Error("Not signed in to Nosana. Run /login nosana first.");
			return token;
		});

	/** For work that outlives the command that started it: the session may have been replaced meanwhile. */
	function notify(message: string, level: "info" | "warning" | "error" = "info") {
		if (current?.hasUI) current.ui.notify(message, level);
	}

	function showStatus() {
		if (!current?.hasUI) return;
		const entries = [...managed.values()];
		if (entries.length === 0) return current.ui.setStatus("nosana", undefined);
		const hourly = entries.reduce((sum, m) => sum + m.usdPerHour, 0);
		const starting = entries.filter((m) => !m.online).length;
		const text = `nosana ${entries.length - starting} up${starting ? `, ${starting} starting` : ""} · ${usd(hourly)}/h`;
		current.ui.setStatus("nosana", text);
	}

	async function refreshModels(ctx: ExtensionContext, signal?: AbortSignal) {
		const result = await ctx.modelRegistry.refresh({ providers: [PROVIDER_ID], force: true, signal });
		const error = result.errors.get(PROVIDER_ID);
		if (error) throw error;
	}

	async function loadGpus(api: NosanaApi, signal?: AbortSignal) {
		const [markets, prices, queued] = await Promise.all([api.markets(signal), api.prices(signal), api.queuedNodes(signal)]);
		return buildGpus(markets, prices, queued);
	}

	const idleMinutes = () => Math.max(0, Number(pi.getFlag("nosana-idle")) || 0);

	// --- Lifecycle ----------------------------------------------------------------------------------

	async function create(api: NosanaApi, plan: Plan, autoStop: boolean, signal?: AbortSignal): Promise<Managed> {
		const { valid, errors } = await api.validate(plan.job, signal);
		if (!valid) throw new Error(`Nosana rejected the job definition:\n${errors.join("\n")}`);
		signal?.throwIfAborted();
		// Not cancellable from here on: an aborted request could still have created (and started) it.
		const deployment = await api.create({
			name: plan.name,
			market: plan.gpu.address,
			replicas: 1,
			timeout: plan.hours * 60,
			strategy: "SIMPLE",
			autostart: true,
			job_definition: plan.job,
		});
		const now = Date.now();
		const entry: Managed = {
			id: deployment.id,
			name: plan.name,
			usdPerHour: plan.gpu.usdPerHour,
			startedAt: now,
			minutes: plan.hours * 60,
			online: false,
			lastActive: now,
			autoStop,
			servesModel: plan.servesModel,
			activate: plan.activate,
		};
		managed.set(entry.id, entry);
		startTimer();
		showStatus();
		return entry;
	}

	async function waitFor(api: NosanaApi, entry: Managed, signal: AbortSignal, onProgress: (text: string) => void) {
		const deployment = await waitUntilOnline(api, entry.id, { signal, onProgress });
		entry.online = true;
		entry.lastActive = Date.now();
		showStatus();
		return deployment;
	}

	/** Best effort: if this fails, the first real message loads the model or shows the actual error. */
	async function warm(entry: Managed, modelId: string, signal: AbortSignal) {
		await warmUp(modelId, signal).catch((error: unknown) => {
			signal.throwIfAborted();
			notify(`Nosana: ${modelId} is online but slow to respond: ${messageOf(error)}`, "warning");
		});
		entry.lastActive = Date.now();
	}

	async function stop(api: NosanaApi, id: string, signal?: AbortSignal) {
		await api.stop(id, signal);
		managed.delete(id);
		showStatus();
	}

	/** Drop deployments that ended by themselves, and stop the ones nobody uses. */
	async function tick() {
		const ctx = current;
		if (!ctx) return;
		if (managed.size === 0) return stopTimer();
		const model = ctx.model;
		if (model?.provider === PROVIDER_ID && !ctx.isIdle()) {
			const entry = managed.get(routeOf(model.id)?.deploymentId ?? "");
			if (entry) entry.lastActive = Date.now(); // A long tool call is not idle time.
		}
		const api = apiFor(ctx);
		for (const entry of managed.values()) {
			if (Date.now() > entry.startedAt + entry.minutes * 60_000) {
				const { status } = await api.deployment(entry.id);
				if (status === "STOPPED" || status === "ERROR" || status === "ARCHIVED") {
					managed.delete(entry.id);
					showStatus();
					notify(`Nosana: ${entry.name} reached its ${entry.minutes / 60} h limit and stopped.`, "warning");
				}
			}
		}
		for (const entry of idleDeployments(managed.values(), idleMinutes() * 60_000)) {
			await stop(api, entry.id);
			notify(`Nosana: stopped ${entry.name} after ${idleMinutes()} idle minutes.`);
		}
	}

	function startTimer() {
		if (timer) return;
		let busy = false;
		timer = setInterval(() => {
			if (busy) return;
			busy = true;
			tick()
				.catch(() => {}) // Offline or similar; the next tick tries again and the server-side limit still holds.
				.finally(() => {
					busy = false;
				});
		}, TICK_MS);
		timer.unref();
	}

	function stopTimer() {
		clearInterval(timer);
		timer = undefined;
	}

	pi.on("session_start", (_event, ctx) => {
		current = ctx;
		closing = new AbortController();
		if (managed.size > 0) startTimer();
		showStatus();
		// A background wait from before /new or /reload was cancelled; pick it up again.
		for (const entry of managed.values()) if (!entry.online) void followInBackground(ctx, entry);
	});

	pi.on("session_shutdown", async (event, ctx) => {
		closing.abort(new Error("session closed"));
		stopTimer();
		if (event.reason === "quit") {
			const api = apiFor(ctx);
			const ours = [...managed.values()].filter((m) => m.autoStop);
			const results = await Promise.allSettled(ours.map((m) => api.stop(m.id, AbortSignal.timeout(10_000))));
			results.forEach((result, i) => {
				const entry = ours[i];
				if (!entry) return;
				if (result.status === "fulfilled") managed.delete(entry.id);
				else process.stderr.write(`Nosana: could not stop ${entry.name} (${entry.id}). Stop it at https://deploy.nosana.com\n`);
			});
		}
		current = undefined;
	});

	// --- Asking before money is spent ---------------------------------------------------------------

	/** Returns whether to stop automatically, or undefined when the user says no. */
	async function approve(ctx: ExtensionContext, api: NosanaApi, plan: Plan, signal?: AbortSignal) {
		const max = plan.gpu.usdPerHour * plan.hours;
		const credits = await api.availableCredits(signal);
		if (!ctx.hasUI) {
			if (pi.getFlag("nosana-allow-deploy") !== true) {
				throw new Error("Deploying costs credits and Pi cannot ask here. Start Pi with --nosana-allow-deploy to allow it.");
			}
			return { autoStop: false }; // Pi exits right after the prompt; the time limit ends the deployment.
		}
		const idle = idleMinutes();
		const auto = plan.servesModel && idle > 0 ? `Deploy, stop when I quit Pi or after ${idle} idle min` : "Deploy, stop when I quit Pi";
		const keep = `Deploy, keep it running for up to ${plan.hours} h`;
		const images = plan.job.ops.map((op) => op.args.image ?? op.type).join(", ");
		const choice = await ctx.ui.select(
			[
				`Start "${plan.name}" on Nosana?`,
				`${plan.gpu.name} at ${usd(plan.gpu.usdPerHour)}/h, limit ${plan.hours} h: at most ${usd(max)}`,
				`Image: ${images}`,
				`Credits available: ${usd(credits)}${credits < max ? " (less than the maximum; this may not start)" : ""}`,
			].join("\n"),
			[auto, keep, "Cancel"],
			{ blockedKind: "permission", signal },
		);
		return choice === auto ? { autoStop: true } : choice === keep ? { autoStop: false } : undefined;
	}

	// --- /nosana ------------------------------------------------------------------------------------

	async function pick<T>(ctx: ExtensionContext, title: string, items: T[], label: (item: T) => string) {
		const labels = items.map((item, i) => `${i + 1}. ${label(item)}`);
		const choice = await ctx.ui.select(title, labels);
		return choice === undefined ? undefined : items[labels.indexOf(choice)];
	}

	async function followInBackground(ctx: ExtensionContext, entry: Managed) {
		const api = apiFor(ctx);
		const signal = closing.signal;
		const progress = (text: string) => ctx.ui.setWidget("nosana", text ? [`Nosana · ${entry.name}: ${text}`] : undefined);
		try {
			progress("starting");
			await waitFor(api, entry, signal, progress);
			if (!entry.servesModel) return notify(`Nosana: ${entry.name} is online. See /nosana status.`);
			await refreshModels(ctx, signal);
			const model = modelsOf(entry.id)[0];
			if (!model) return notify(`Nosana: ${entry.name} is online but lists no models yet. Try /nosana use.`, "warning");
			progress("loading the model onto the GPU");
			await warm(entry, model.id, signal);
			if (!managed.has(entry.id)) return; // Stopped by the user while loading.
			if (entry.activate && ctx.isIdle() && (await pi.setModel(model))) notify(`Nosana: now using ${model.id} on your own GPU.`);
			else notify(`Nosana: ${model.id} is ready. Switch with /nosana use.`);
		} catch (error) {
			if (signal.aborted) return; // Session replaced or quitting; ctx is stale.
			if (!managed.has(entry.id)) return; // Stopped by the user while starting.
			notify(`Nosana: ${entry.name} did not come online. ${messageOf(error)}`, "error");
			await stop(api, entry.id).catch(() => notify(`Nosana: could not stop ${entry.name}; check /nosana status.`, "error"));
		} finally {
			if (!signal.aborted) progress("");
		}
	}

	async function deployCommand(ctx: ExtensionContext, query: string) {
		const api = apiFor(ctx);
		await api.availableCredits(); // Fail on a missing login before asking anything.
		const [templates, gpus] = await Promise.all([api.templates(), loadGpus(api)]);
		const chat = templates.filter(isChatTemplate);
		const matches = chat.filter((t) => `${t.id} ${t.name}`.toLowerCase().includes(query.toLowerCase()));
		if (matches.length === 0) return notify(`No Nosana model template matches "${query}".`, "warning");
		const exact = matches.find((t) => t.id === query);
		const template =
			exact ??
			(await pick(ctx, "Which model?", matches, (t) => {
				const job = t.jobDefinition as JobDefinition;
				const best = gpusFor(gpus, { vramGb: templateVramGb(t), job })[0];
				const vram = templateVramGb(t);
				return `${t.name}${vram ? ` · ${Math.ceil(vram)} GB` : ""}${best ? ` · from ${usd(best.usdPerHour)}/h` : ""}`;
			}));
		if (!template?.jobDefinition) return;
		const fitting = gpusFor(gpus, { vramGb: templateVramGb(template), job: template.jobDefinition });
		if (fitting.length === 0) return notify(`No GPU market fits ${template.name}.`, "warning");
		const gpu = await pick(ctx, "Which GPU?", fitting, describeGpu);
		if (!gpu) return;
		const hours = await pick(ctx, "Time limit? Nosana stops it after this, whatever happens to Pi.", HOURS, (h) => `${h} h · at most ${usd(h * gpu.usdPerHour)}`);
		if (!hours) return;
		const plan: Plan = { name: `pi-${template.id}`, job: prepareJob(template.jobDefinition), gpu, hours, servesModel: true, activate: true };
		const approval = await approve(ctx, api, plan);
		if (!approval) return;
		const entry = await create(api, plan, approval.autoStop);
		notify(`Nosana: starting ${entry.name} (${entry.id}). This takes minutes; keep working, Pi switches when it is ready.`);
		void followInBackground(ctx, entry);
	}

	const isLive = (d: Deployment) => ["STARTING", "RUNNING", "STOPPING", "INSUFFICIENT_FUNDS"].includes(d.status);

	function describe(d: Deployment): string {
		const url = d.endpoints.find((e) => e.online)?.url;
		const state = url ? "online" : d.status === "RUNNING" ? (d.active_jobs > 0 ? "loading" : "waiting for a host") : d.status.toLowerCase();
		const mine = managed.get(d.id);
		return `${d.name} · ${state}${mine ? ` · ${usd(mine.usdPerHour)}/h · started here` : ""}${url ? ` · ${url}` : ""}`;
	}

	async function pickDeployment(ctx: ExtensionContext, api: NosanaApi, title: string, id: string, liveOnly: boolean) {
		const all = await api.deployments();
		const items = liveOnly ? all.filter(isLive) : all;
		if (id) {
			const found = items.find((d) => d.id === id || d.name === id);
			if (!found) notify(`No matching deployment: ${id}`, "warning");
			return found;
		}
		if (items.length === 0) {
			notify("No deployments on Nosana.");
			return undefined;
		}
		return pick(ctx, title, items, describe);
	}

	const commands: Record<string, { help: string; run: (ctx: ExtensionContext, arg: string) => Promise<unknown> }> = {
		deploy: { help: "Deploy a model and switch Pi to it", run: deployCommand },
		status: {
			help: "Live deployments, endpoints and credits",
			run: async (ctx) => {
				const api = apiFor(ctx);
				const [all, credits] = await Promise.all([api.deployments(), api.availableCredits()]);
				const live = all.filter(isLive).map(describe);
				notify([`Credits available: ${usd(credits)}`, ...(live.length ? live : ["Nothing is running."])].join("\n"));
			},
		},
		use: {
			help: "Switch Pi to a model that is online",
			run: async (ctx) => {
				await refreshModels(ctx);
				const models = provider.getModels();
				if (models.length === 0) return notify("No model is online. Start one with /nosana deploy.", "warning");
				const model = await pick(ctx, "Which model?", [...models], (m) => `${m.id} · ${Math.round(m.contextWindow / 1024)}K context`);
				if (model && (await pi.setModel(model))) notify(`Nosana: now using ${model.id}.`);
			},
		},
		logs: {
			help: "Events and container output of a deployment",
			run: async (ctx, arg) => {
				const api = apiFor(ctx);
				const deployment = await pickDeployment(ctx, api, "Logs of which deployment?", arg, false);
				if (deployment) notify(await report(api, deployment));
			},
		},
		stop: {
			help: "Stop a deployment",
			run: async (ctx, arg) => {
				const api = apiFor(ctx);
				const deployment = await pickDeployment(ctx, api, "Stop which deployment?", arg, true);
				if (!deployment) return;
				if (!managed.has(deployment.id) && !(await ctx.ui.confirm(`Stop ${deployment.name}?`, "This Pi session did not start it."))) return;
				await stop(api, deployment.id);
				notify(`Nosana: stopped ${deployment.name}.`);
			},
		},
	};

	pi.registerCommand("nosana", {
		description: "Deploy, use and stop GPU models on Nosana",
		getArgumentCompletions: (prefix) => {
			const items = Object.entries(commands).filter(([name]) => name.startsWith(prefix));
			return items.length ? items.map(([name, c]) => ({ value: name, label: name, description: c.help })) : null;
		},
		handler: async (args, ctx) => {
			if (!ctx.hasUI) return;
			let [name = "", ...rest] = args.trim().split(/\s+/);
			try {
				if (!name) {
					const choice = await pick(ctx, "Nosana", Object.entries(commands), ([key, c]) => `${key} · ${c.help}`);
					if (!choice) return;
					name = choice[0];
				}
				const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
				if (!command) return notify(`Unknown: ${name}. Use one of ${Object.keys(commands).join(", ")}.`, "warning");
				await command.run(ctx, rest.join(" "));
			} catch (error) {
				notify(messageOf(error), "error");
			}
		},
	});

	// --- Tools for the agent ------------------------------------------------------------------------

	const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: undefined });

	pi.registerTool({
		name: "nosana_catalog",
		label: "Nosana catalog",
		description:
			"List what can be deployed on the Nosana GPU network: ready-made templates (LLMs, ComfyUI, Whisper, Jupyter and more) or GPU markets with VRAM, hourly price in USD and how many hosts are free now.",
		promptSnippet: "List Nosana GPU templates or GPU prices",
		parameters: Type.Object({
			kind: StringEnum(["templates", "gpus"] as const),
			search: Type.Optional(Type.String({ description: "Only entries containing this text" })),
		}),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const api = apiFor(ctx);
			const lines =
				params.kind === "gpus"
					? (await loadGpus(api, signal)).sort((a, b) => a.usdPerHour - b.usdPerHour).map((gpu) => `${gpu.slug}: ${describeGpu(gpu)}`)
					: (await api.templates(signal)).filter((t) => t.jobDefinition).map(describeTemplate);
			const search = params.search?.toLowerCase();
			const matches = search ? lines.filter((line) => line.toLowerCase().includes(search)) : lines;
			return text(matches.join("\n") || "Nothing matches.");
		},
	});

	pi.registerTool({
		name: "nosana_deploy",
		label: "Nosana deploy",
		description:
			"Start a GPU deployment on Nosana from a template or a job definition, wait until it is online and return its endpoint URLs. Costs the user credits; the user is asked to approve GPU, time limit and maximum cost. Endpoints are public URLs.",
		promptSnippet: "Start a GPU workload on Nosana (asks the user first)",
		promptGuidelines: [
			"Use nosana_deploy only when the user wants something to run on a remote GPU, and call nosana_stop when that work is done.",
		],
		executionMode: "sequential",
		parameters: Type.Object({
			template: Type.Optional(Type.String({ description: "Template ID from nosana_catalog" })),
			job_definition: Type.Optional(
				Type.String({ description: "Nosana job definition as JSON, instead of a template. Services must listen on 0.0.0.0." }),
			),
			gpu: Type.Optional(Type.String({ description: "GPU slug from nosana_catalog. Default: cheapest free GPU that fits" })),
			hours: Type.Optional(Type.Integer({ minimum: 1, maximum: 24, description: "Time limit, default 1" })),
			context_length: Type.Optional(Type.Integer({ minimum: 2048, description: "Context window for Ollama templates" })),
		}),
		async execute(_id, params, signal, onUpdate, ctx) {
			if (!params.template === !params.job_definition) throw new Error("Pass either template or job_definition.");
			const api = apiFor(ctx);
			let template: Template | undefined;
			let source: JobDefinition;
			if (params.template) {
				template = (await api.templates(signal)).find((t) => t.id === params.template);
				if (!template?.jobDefinition) throw new Error(`No deployable template "${params.template}". List them with nosana_catalog.`);
				source = template.jobDefinition;
			} else {
				source = JSON.parse(params.job_definition as string) as JobDefinition;
				const { valid, errors } = await api.validate(source, signal);
				if (!valid) throw new Error(`Invalid job definition:\n${errors.join("\n")}`);
			}
			const gpus = await loadGpus(api, signal);
			const gpu = params.gpu
				? gpus.find((g) => g.slug === params.gpu)
				: template && gpusFor(gpus, { vramGb: templateVramGb(template), job: source })[0];
			if (!gpu) throw new Error(params.gpu ? `Unknown GPU "${params.gpu}".` : "Choose a gpu; list them with nosana_catalog.");

			const plan: Plan = {
				name: `pi-${template?.id ?? source.ops[0]?.id ?? "job"}`,
				job: prepareJob(source, { contextLength: params.context_length }),
				gpu,
				hours: params.hours ?? 1,
				servesModel: template !== undefined && isChatTemplate(template),
				activate: false, // The agent may be in the middle of something; the user decides.
			};
			const approval = await approve(ctx, api, plan, signal);
			if (!approval) return text("The user declined. Do not try again unless they ask for it.");
			const entry = await create(api, plan, approval.autoStop, signal);
			const progress = (line: string) => onUpdate?.(text(`${entry.name} (${entry.id}): ${line}`));
			progress("starting");

			let deployment: Deployment;
			try {
				const wait = [closing.signal, AbortSignal.timeout(20 * 60_000), ...(signal ? [signal] : [])];
				deployment = await waitFor(api, entry, AbortSignal.any(wait), progress);
			} catch (error) {
				if (signal?.aborted || closing.signal.aborted || (error as Error).name === "TimeoutError") {
					if (!closing.signal.aborted) void followInBackground(ctx, entry); // Still needs idle tracking.
					return text(`${entry.name} (${entry.id}) is still starting and costs credits once a host runs it. Check it with nosana_status or stop it with nosana_stop.`);
				}
				await stop(api, entry.id);
				throw new Error(`${messageOf(error)} The deployment was stopped.`);
			}
			const lines = [`${entry.name} is online. Deployment ID: ${entry.id}`, ...deployment.endpoints.map((e) => `${e.opId} port ${e.port}: ${e.url}`)];
			if (plan.servesModel) {
				await refreshModels(ctx, signal).catch(() => {});
				const ids = modelsOf(entry.id).map((m) => m.id);
				progress("loading the model onto the GPU");
				if (ids[0]) await warm(entry, ids[0], AbortSignal.any([closing.signal, ...(signal ? [signal] : [])])).catch(() => {});
				if (ids.length) lines.push(`OpenAI-compatible API under /v1, model: ${ids.join(", ")}. The user can switch Pi to it with /nosana use.`);
			}
			return text(lines.join("\n"));
		},
	});

	pi.registerTool({
		name: "nosana_status",
		label: "Nosana status",
		description:
			"Without an ID: the user's live Nosana deployments and available credits. With an ID: endpoints, recent events and the end of the container output (available after the job has finished).",
		promptSnippet: "Show Nosana deployments, credits, events and logs",
		parameters: Type.Object({ deployment_id: Type.Optional(Type.String()) }),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const api = apiFor(ctx);
			if (params.deployment_id) return text(await report(api, await api.deployment(params.deployment_id, signal), signal));
			const [all, credits] = await Promise.all([api.deployments(undefined, signal), api.availableCredits(signal)]);
			const live = all.filter(isLive).map((d) => `${d.id}: ${describe(d)}`);
			return text([`Credits available: ${usd(credits)}`, ...(live.length ? live : ["Nothing is running."])].join("\n"));
		},
	});

	pi.registerTool({
		name: "nosana_stop",
		label: "Nosana stop",
		description: "Stop a Nosana deployment. The user is asked first when this Pi session did not start it.",
		promptSnippet: "Stop a Nosana deployment",
		parameters: Type.Object({ deployment_id: Type.String() }),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const api = apiFor(ctx);
			const deployment = await api.deployment(params.deployment_id, signal);
			if (!managed.has(deployment.id)) {
				const ok = ctx.hasUI && (await ctx.ui.confirm(`Stop ${deployment.name}?`, "This Pi session did not start it.", { signal }));
				if (!ok) return text("Not stopped: this Pi session did not start it and the user did not approve.");
			}
			await stop(api, deployment.id, signal);
			return text(`Stopped ${deployment.name}.`);
		},
	});
}

function describeTemplate(t: Template): string {
	const vram = templateVramGb(t);
	return `${t.id}: ${t.name}${vram ? ` · needs ${Math.ceil(vram)} GB VRAM` : ""} · ${t.category ?? ""}`;
}

async function report(api: NosanaApi, deployment: Deployment, signal?: AbortSignal): Promise<string> {
	const [events, result] = await Promise.all([api.events(deployment.id, signal), api.latestJobResult(deployment.id, signal)]);
	const lines = [
		`${deployment.name} (${deployment.id}): ${deployment.status}, ${deployment.active_jobs} active job(s)`,
		...deployment.endpoints.map((e) => `${e.online ? "online " : "offline"} ${e.opId} port ${e.port}: ${e.url}`),
		"",
		"Events, newest first:",
		...events.slice(0, 8).map((e) => `${e.created_at} ${e.type}: ${e.message}`),
	];
	for (const op of result?.opStates ?? []) {
		const output = (op.logs ?? []).map((l) => l.log ?? "").join("").trimEnd().split("\n").slice(-LOG_LINES);
		lines.push("", `Output of ${op.operationId} (exit code ${op.exitCode ?? "none"}):`, ...output.map((l) => l.slice(0, 500)));
	}
	if (!result) lines.push("", "No container output yet; Nosana returns it when the job has finished.");
	return lines.join("\n");
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
