/** Waiting for deployments, and stopping the ones this Pi process started. */
import { type Deployment, type DeploymentEvent, type NosanaApi, NosanaApiError } from "./api.ts";

export interface Managed {
	id: string;
	name: string;
	usdPerHour: number;
	startedAt: number;
	/** Server-side limit: Nosana stops the job after this, even if Pi crashed. */
	minutes: number;
	online: boolean;
	lastActive: number;
	/** Stop on quit, and when idle if it serves a model. */
	autoStop: boolean;
	servesModel: boolean;
	/** Switch Pi to the model once it is online. */
	activate: boolean;
}

const DEAD = new Set(["ERROR", "INSUFFICIENT_FUNDS", "STOPPING", "STOPPED", "ARCHIVED"]);

/** `/reload` and `/new` load the extension again; the list has to survive that. */
export function managedDeployments(): Map<string, Managed> {
	const key = Symbol.for("pi-nosana.managed");
	const store = globalThis as unknown as Record<symbol, Map<string, Managed> | undefined>;
	store[key] ??= new Map();
	return store[key];
}

export function idleDeployments(managed: Iterable<Managed>, idleMs: number, now = Date.now()): Managed[] {
	if (idleMs <= 0) return [];
	return [...managed].filter((m) => m.autoStop && m.servesModel && m.online && now - m.lastActive >= idleMs);
}

/** What the newest events say about a deployment that is not online yet. */
export function describeProgress(deployment: Deployment, events: DeploymentEvent[]): string {
	if (deployment.active_jobs > 0) return "host found, loading image and model";
	const latest = events[0];
	if (latest?.type === "JOB_RESERVE_WAITING") return "waiting for a free GPU in this market";
	return deployment.status === "RUNNING" ? "waiting for a host" : deployment.status.toLowerCase();
}

export function failureIn(events: DeploymentEvent[]): string | undefined {
	// One failed listing is retried by Nosana; several in a row will not fix themselves.
	const recent = events.slice(0, 3);
	return recent.length === 3 && recent.every((e) => /ERROR|FAILED/.test(e.type)) ? recent[0]?.message : undefined;
}

export async function waitUntilOnline(
	api: NosanaApi,
	id: string,
	options: { signal: AbortSignal; onProgress: (text: string) => void; pollMs?: number },
): Promise<Deployment> {
	let failures = 0;
	let last = "";
	for (;;) {
		options.signal.throwIfAborted();
		try {
			const deployment = await api.deployment(id, options.signal);
			if (deployment.endpoints.some((e) => e.online)) return deployment;
			const events = await api.events(id, options.signal);
			if (DEAD.has(deployment.status)) {
				throw new DeploymentFailed(`Deployment is ${deployment.status}. ${events[0]?.message ?? ""}`.trim());
			}
			const failure = failureIn(events);
			if (failure) throw new DeploymentFailed(`Nosana cannot start this deployment: ${failure}`);
			// Nothing is exposed, so a running job is all there is to wait for.
			if (deployment.endpoints.length === 0 && deployment.active_jobs > 0) return deployment;
			const text = describeProgress(deployment, events);
			if (text !== last) options.onProgress(text);
			last = text;
			failures = 0;
		} catch (error) {
			options.signal.throwIfAborted();
			const permanent = error instanceof NosanaApiError && error.status >= 400 && error.status < 500 && error.status !== 429;
			if (error instanceof DeploymentFailed || permanent || ++failures >= 5) throw error;
		}
		await sleep(options.pollMs ?? 5_000, options.signal);
	}
}

export class DeploymentFailed extends Error {}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal.reason);
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal.addEventListener("abort", onAbort, { once: true });
	});
}
