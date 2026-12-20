import assert from "node:assert/strict";
import { test } from "node:test";
import type { Deployment, DeploymentEvent, NosanaApi } from "../src/api.ts";
import { idleDeployments, type Managed, waitUntilOnline } from "../src/lifecycle.ts";

const deployment = (over: Partial<Deployment>): Deployment => ({
	id: "d", name: "d", market: "m", status: "RUNNING", strategy: "SIMPLE", active_revision: 1, active_jobs: 0, created_at: "",
	endpoints: [{ opId: "s", port: 80, url: "http://x", online: false }], ...over,
});
const event = (type: string, message = type): DeploymentEvent => ({ type, message, created_at: "" });

function fake(steps: (Deployment | Error)[], events: DeploymentEvent[] = []) {
	let i = 0;
	return {
		async deployment() {
			const step = steps[Math.min(i++, steps.length - 1)];
			if (step instanceof Error) throw step;
			return step;
		},
		events: async () => events,
	} as unknown as NosanaApi;
}
const run = (api: NosanaApi, progress: string[] = [], signal = new AbortController().signal) =>
	waitUntilOnline(api, "d", { signal, onProgress: (t) => progress.push(t), pollMs: 1 });

test("reports each stage once, survives a network error, returns when online", async () => {
	const progress: string[] = [];
	const waiting = deployment({});
	const online = deployment({ active_jobs: 1, endpoints: [{ opId: "s", port: 80, url: "http://x", online: true }] });
	await run(fake([waiting, waiting, new Error("offline"), deployment({ active_jobs: 1 }), online], [event("JOB_RESERVE_WAITING")]), progress);
	assert.deepEqual(progress, ["waiting for a free GPU in this market", "host found, loading image and model"]);
});

test("gives up on dead deployments and repeated listing errors", async () => {
	await assert.rejects(run(fake([deployment({ status: "INSUFFICIENT_FUNDS" })])), /INSUFFICIENT_FUNDS/);
	await assert.rejects(run(fake([deployment({})], Array(3).fill(event("JOB_LIST_ERROR", "timeout too short")))), /timeout too short/);
});

test("can be cancelled", async () => {
	await assert.rejects(run(fake([deployment({})]), [], AbortSignal.timeout(20)));
});

test("only idle, online, auto-stop model deployments are stopped", () => {
	const base: Managed = { id: "a", name: "a", usdPerHour: 1, startedAt: 0, minutes: 60, online: true, lastActive: 0, autoStop: true, servesModel: true, activate: true };
	const all = [base, { ...base, id: "kept", autoStop: false }, { ...base, id: "loading", online: false }, { ...base, id: "job", servesModel: false }, { ...base, id: "busy", lastActive: 950 }];
	assert.deepEqual(idleDeployments(all, 100, 1000).map((m) => m.id), ["a"]);
	assert.deepEqual(idleDeployments(all, 0, 1000), []);
});
