/** Small client for the Nosana HTTP API. Spec: https://api.nosana.com/openapi.json */

export const API_URL = "https://api.nosana.com";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface JobOp {
	type: string;
	id: string;
	args: {
		image?: string;
		cmd?: string | string[];
		entrypoint?: string | string[];
		env?: Record<string, string> | null;
		[key: string]: unknown;
	};
}

export interface JobDefinition {
	version: string;
	type: string;
	ops: JobOp[];
	meta?: { [key: string]: unknown };
	global?: { variables?: Record<string, string>; [key: string]: unknown } | null;
	[key: string]: unknown;
}

export interface Template {
	id: string;
	name: string;
	category?: string | null;
	/** Megabytes. */
	vram_requirement?: number | null;
	jobDefinition: JobDefinition | null;
}

export interface Market {
	address: string;
	slug: string;
	name: string;
	type: "PREMIUM" | "COMMUNITY" | "OTHER";
	client?: boolean;
	metadata?: { key: string; value: string }[];
}

export interface Endpoint {
	opId: string;
	port: number | string;
	url: string;
	online: boolean;
}

export interface Deployment {
	id: string;
	name: string;
	market: string | null;
	status: string;
	strategy: string;
	/** Minutes. */
	timeout?: number | null;
	active_revision: number;
	active_jobs: number;
	created_at: string;
	endpoints: Endpoint[];
}

export interface DeploymentEvent {
	type: string;
	message: string;
	created_at: string;
}

export interface JobResult {
	opStates?: {
		operationId: string;
		exitCode: number | null;
		status: string | null;
		logs?: { type: string; log: string | null }[];
	}[];
}

export interface CreateDeployment {
	name: string;
	market: string;
	replicas: number;
	timeout: number;
	strategy: "SIMPLE";
	autostart: boolean;
	job_definition: JobDefinition;
}

export class NosanaApiError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.name = "NosanaApiError";
		this.status = status;
	}
}

export class NosanaApi {
	private readonly getToken: () => Promise<string>;
	private readonly baseUrl: string;

	constructor(getToken: () => Promise<string>, baseUrl = API_URL) {
		this.getToken = getToken;
		this.baseUrl = baseUrl;
	}

	private async request<T>(
		method: "GET" | "POST",
		path: string,
		options: { body?: unknown; signal?: AbortSignal; auth?: boolean } = {},
	): Promise<T> {
		const headers: Record<string, string> = { accept: "application/json" };
		if (options.auth !== false) headers.authorization = `Bearer ${await this.getToken()}`;
		if (options.body !== undefined) headers["content-type"] = "application/json";

		const timeout = AbortSignal.timeout(30_000);
		const response = await fetch(this.baseUrl + path, {
			method,
			headers,
			body: options.body === undefined ? undefined : JSON.stringify(options.body),
			signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
		});
		const text = await response.text();
		if (!response.ok) {
			const hint = response.status === 401 ? " Run /login nosana to sign in again." : "";
			throw new NosanaApiError(
				response.status,
				`Nosana API ${method} ${path} failed (${response.status}): ${errorMessage(text)}${hint}`,
			);
		}
		return (text ? JSON.parse(text) : undefined) as T;
	}

	// Public data, no sign-in needed.

	templates(signal?: AbortSignal): Promise<Template[]> {
		return this.request("GET", "/templates/", { signal, auth: false });
	}
	markets(signal?: AbortSignal): Promise<Market[]> {
		return this.request("GET", "/markets/", { signal, auth: false });
	}
	/** Hourly prices in USD, network fee included. */
	prices(signal?: AbortSignal): Promise<{ address: string; usd_reward_per_hour: number | null }[]> {
		return this.request("GET", "/markets/prices", { signal, auth: false });
	}
	/** Hosts that are idle and waiting for a job. */
	queuedNodes(signal?: AbortSignal): Promise<{ marketAddress: string }[]> {
		return this.request("GET", "/nodes/queued-nodes", { signal, auth: false });
	}

	// Account data.

	/** Credits that are not spent or reserved, in USD. */
	async availableCredits(signal?: AbortSignal): Promise<number> {
		const b = await this.request<{ assignedCredits: number; reservedCredits: number; settledCredits: number }>(
			"GET",
			"/credits/balance",
			{ signal },
		);
		return (b.assignedCredits - b.reservedCredits - b.settledCredits) / 100;
	}
	async deployments(status?: string, signal?: AbortSignal): Promise<Deployment[]> {
		const query = new URLSearchParams({ limit: "50", ...(status && { status }) });
		return (await this.request<{ deployments: Deployment[] }>("GET", `/deployments?${query}`, { signal })).deployments;
	}
	deployment(id: string, signal?: AbortSignal): Promise<Deployment> {
		return this.request("GET", `/deployments/${encodeURIComponent(id)}`, { signal });
	}
	/** Newest first. */
	async events(id: string, signal?: AbortSignal): Promise<DeploymentEvent[]> {
		const path = `/deployments/${encodeURIComponent(id)}/events`;
		return (await this.request<{ events: DeploymentEvent[] }>("GET", path, { signal })).events;
	}
	/** The job definition of the active revision. */
	async activeJobDefinition(deployment: Deployment, signal?: AbortSignal): Promise<JobDefinition | undefined> {
		const path = `/deployments/${encodeURIComponent(deployment.id)}/revisions`;
		const { revisions } = await this.request<{ revisions: { revision: number; job_definition: JobDefinition }[] }>(
			"GET",
			path,
			{ signal },
		);
		return revisions.find((r) => r.revision === deployment.active_revision)?.job_definition;
	}
	/** Container output of the newest job. Nosana only returns it once the job has finished. */
	async latestJobResult(id: string, signal?: AbortSignal): Promise<JobResult | null> {
		const base = `/deployments/${encodeURIComponent(id)}/jobs`;
		const { jobs } = await this.request<{ jobs: { job: string }[] }>("GET", base, { signal });
		const job = jobs[0]?.job;
		if (!job) return null;
		const detail = await this.request<{ jobResult: JobResult | null }>("GET", `${base}/${encodeURIComponent(job)}`, {
			signal,
		});
		return detail.jobResult;
	}
	/** Needs a sign-in, although the OpenAPI spec lists no security for it. */
	validate(job_definition: JobDefinition, signal?: AbortSignal): Promise<{ valid: boolean; errors: string[] }> {
		return this.request("POST", "/deployments/validate", { body: { job_definition }, signal });
	}
	create(body: CreateDeployment, signal?: AbortSignal): Promise<Deployment> {
		return this.request("POST", "/deployments/create", { body, signal });
	}
	async stop(id: string, signal?: AbortSignal): Promise<void> {
		await this.request("POST", `/deployments/${encodeURIComponent(id)}/stop`, { signal });
	}
}

function errorMessage(text: string): string {
	try {
		const body = JSON.parse(text) as { message?: unknown; error?: unknown };
		for (const value of [body.message, body.error]) {
			if (typeof value === "string" && value) return value.slice(0, 500);
		}
	} catch {
		// Not JSON.
	}
	return text.slice(0, 500) || "empty response";
}
