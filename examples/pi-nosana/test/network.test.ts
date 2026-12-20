import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { after, test } from "node:test";
import { createNosanaOAuth } from "../src/oauth.ts";
import { createNosanaProvider } from "../src/provider.ts";

const closers: (() => void)[] = [];
after(() => closers.forEach((close) => close()));

async function serve(handler: (req: IncomingMessage, body: string, res: ServerResponse) => unknown): Promise<string> {
	const server = createServer(async (req, res) => {
		let body = "";
		for await (const chunk of req) body += chunk;
		const reply = await handler(req, body, res);
		if (reply !== undefined) res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	closers.push(() => { server.close(); server.closeAllConnections(); });
	return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

const TOKEN = "nos_SECRET";

test("the Nosana credential never reaches the GPU host", async () => {
	const seen: (string | undefined)[] = [];
	const host = await serve((req, body, res) => {
		seen.push(req.headers.authorization);
		assert.ok(!JSON.stringify(req.headers).includes(TOKEN) && !body.includes(TOKEN), "credential leaked");
		if (req.headers.authorization !== "Bearer own-key") return void res.writeHead(401).end("{}");
		if (req.url === "/v1/models") return { data: [{ id: "m", max_model_len: 50000 }] };
		assert.equal(JSON.parse(body).model, "m");
		if (!JSON.parse(body).stream) return {}; // Warm-up.
		res.writeHead(200, { "content-type": "text/event-stream" });
		for (const delta of [{ role: "assistant", content: "hel" }, { content: "lo" }]) res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`);
		res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
	});
	const apiUrl = await serve((req) => {
		assert.equal(req.headers.authorization, `Bearer ${TOKEN}`);
		if (req.url?.includes("/revisions")) {
			return { revisions: [{ revision: 1, job_definition: { version: "0.1", type: "container", ops: [{ type: "container/run", id: "s", args: { env: { MY_API_KEY: "own-key" } } }] } }] };
		}
		const deployment = (id: string) => ({ id, name: id, status: "RUNNING", active_revision: 1, active_jobs: 1, endpoints: [{ opId: "s", port: 1, url: host, online: true }] });
		return { deployments: [deployment("first111"), deployment("second22")] };
	});

	const active: string[] = [];
	const { provider, warmUp } = createNosanaProvider({ apiUrl, onActivity: (id) => active.push(id) });
	await provider.refreshModels?.({
		credential: { type: "api_key", key: TOKEN },
		allowNetwork: true,
		signal: new AbortController().signal,
		publish: async ({ update }) => { update?.(); return true; },
	});
	const models = provider.getModels();
	assert.deepEqual(models.map((m) => [m.id, m.contextWindow]), [["m", 50000], ["m@second", 50000]]);

	await warmUp("m@second", new AbortController().signal);

	const message = await provider
		.streamSimple(models[1]!, { messages: [{ role: "user", content: "hi", timestamp: 0 }] } as never, { apiKey: TOKEN, headers: { Authorization: `Bearer ${TOKEN}` } })
		.result();
	assert.equal(message.errorMessage, undefined);
	assert.equal(message.model, "m@second");
	assert.deepEqual(message.content.map((c) => c.type === "text" && c.text), ["hello"]);
	assert.ok(active.includes("second22"));
	assert.ok(seen.includes("Bearer own-key"));
});

test("OAuth: registers, uses PKCE and state, refreshes with the stored client", async () => {
	let challenge = "";
	const issuer = await serve((req, body) => {
		if (req.url === "/register") {
			assert.equal(JSON.parse(body).token_endpoint_auth_method, "none");
			return { client_id: "client-1" };
		}
		const form = new URLSearchParams(body);
		assert.equal(form.get("client_id"), "client-1");
		if (form.get("grant_type") === "refresh_token") return { access_token: "a2", expires_in: 3600 };
		assert.equal(createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url"), challenge);
		return { access_token: "a1", refresh_token: "r1", expires_in: 3600 };
	});
	const oauth = createNosanaOAuth({ register: `${issuer}/register`, authorize: `${issuer}/auth`, token: `${issuer}/token` });
	const signal = new AbortController().signal;

	const login = (how: "browser" | "paste") =>
		oauth.login({
			signal,
			notify(event) {
				if (event.type !== "auth_url") return;
				const url = new URL(event.url);
				challenge = url.searchParams.get("code_challenge") ?? "";
				redirect = new URL(url.searchParams.get("redirect_uri") ?? "");
				state = url.searchParams.get("state") ?? "";
				if (how === "browser") void (async () => {
					assert.equal((await fetch(`${redirect}?code=evil&state=wrong`)).status, 404);
					await fetch(`${redirect}?code=good&state=${state}`);
				})();
			},
			prompt: (prompt) => how === "paste" ? Promise.resolve(`${redirect}?code=good&state=${state}`) : new Promise((_, reject) => prompt.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
		});
	let redirect = new URL("http://x");
	let state = "";

	for (const how of ["browser", "paste"] as const) {
		const credential = await login(how);
		assert.deepEqual([credential.access, credential.refresh, credential.clientId], ["a1", "r1", "client-1"]);
		const next = await oauth.refresh(credential, signal);
		assert.deepEqual([next.access, next.refresh, next.clientId], ["a2", "r1", "client-1"]);
	}
});
