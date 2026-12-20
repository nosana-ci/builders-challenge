/**
 * "Connect with Nosana": OAuth 2.1 authorization code flow with PKCE.
 *
 * Each login registers itself as a public client (RFC 7591) with a loopback redirect, so there is no
 * client ID or secret to ship or configure. The client ID is stored next to the tokens because
 * refreshing needs it.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { OAuthAuth, OAuthCredential, ProviderAuthInteraction } from "@earendil-works/pi-ai";

export interface OAuthEndpoints {
	register: string;
	authorize: string;
	token: string;
}

export const NOSANA_OAUTH: OAuthEndpoints = {
	register: "https://client-manager.k8s.prd.nosana.com/auth/oauth/register",
	authorize: "https://api.nosana.com/auth/oauth/auth",
	token: "https://api.nosana.com/auth/oauth/token",
};

const SCOPES = "openid offline_access credits:read deployments:read deployments:write";
const CALLBACK_PATH = "/callback";
const LOGIN_TIMEOUT_MS = 5 * 60_000;
const EXPIRY_MARGIN_MS = 2 * 60_000;

async function postJson(url: string, init: RequestInit, signal: AbortSignal): Promise<Record<string, unknown>> {
	const response = await fetch(url, {
		...init,
		method: "POST",
		signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
	});
	const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
	if (!response.ok) {
		const detail = body.error_description ?? body.error ?? body.message ?? "no details";
		throw new Error(`Nosana sign-in failed (HTTP ${response.status}): ${String(detail)}`);
	}
	return body;
}

function toCredential(body: Record<string, unknown>, clientId: string, previousRefresh?: string): OAuthCredential {
	const access = body.access_token;
	const refresh = body.refresh_token ?? previousRefresh;
	if (typeof access !== "string" || typeof refresh !== "string") {
		throw new Error("Nosana sign-in returned no access or refresh token");
	}
	const lifetime = typeof body.expires_in === "number" ? body.expires_in * 1000 : 3_600_000;
	return { type: "oauth", access, refresh, expires: Date.now() + lifetime - EXPIRY_MARGIN_MS, clientId };
}

/** Read the code from a redirect URL. Checks `state`, so a URL from another login is rejected. */
export function codeFromRedirect(params: URLSearchParams, state: string): string {
	if (params.get("state") !== state) throw new Error("Nosana sign-in: state mismatch, please try again");
	const error = params.get("error_description") ?? params.get("error");
	if (error) throw new Error(`Nosana sign-in was refused: ${error}`);
	const code = params.get("code");
	if (!code) throw new Error("Nosana sign-in: the redirect has no authorization code");
	return code;
}

/** Listen on a free loopback port for the browser to come back. */
async function listenForRedirect(state: string) {
	let resolve!: (code: string) => void;
	let reject!: (error: Error) => void;
	const code = new Promise<string>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	code.catch(() => {}); // May settle after the manual prompt already won.

	const server = createServer((request, response) => {
		const url = new URL(request.url ?? "/", "http://127.0.0.1");
		// Ignore stray requests: only a redirect carrying our state can finish or fail the login.
		if (request.method !== "GET" || url.pathname !== CALLBACK_PATH || url.searchParams.get("state") !== state) {
			response.writeHead(404).end();
			return;
		}
		const finish = (message: string) => {
			response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
			response.end(message);
		};
		try {
			resolve(codeFromRedirect(url.searchParams, state));
			finish("Nosana approved the sign-in. You can close this tab and go back to Pi.");
		} catch (error) {
			reject(error as Error);
			finish("Nosana sign-in did not complete. Go back to Pi for details.");
		}
	});
	await new Promise<void>((res, rej) => {
		server.once("error", rej);
		server.listen(0, "127.0.0.1", res);
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Could not open a local port for the sign-in");
	return {
		redirectUri: `http://127.0.0.1:${address.port}${CALLBACK_PATH}`,
		code,
		close: () => {
			server.close();
			server.closeAllConnections();
		},
	};
}

export function createNosanaOAuth(endpoints: OAuthEndpoints = NOSANA_OAUTH): OAuthAuth {
	async function login(interaction: ProviderAuthInteraction): Promise<OAuthCredential> {
		const state = randomBytes(16).toString("base64url");
		const verifier = randomBytes(32).toString("base64url");
		const callback = await listenForRedirect(state);
		const manual = new AbortController();
		const signal = AbortSignal.any([interaction.signal, AbortSignal.timeout(LOGIN_TIMEOUT_MS)]);
		try {
			const client = await postJson(
				endpoints.register,
				{
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						client_name: "Pi coding agent (pi-nosana)",
						redirect_uris: [callback.redirectUri],
						grant_types: ["authorization_code", "refresh_token"],
						response_types: ["code"],
						token_endpoint_auth_method: "none",
						scope: SCOPES,
					}),
				},
				signal,
			);
			const clientId = client.client_id;
			if (typeof clientId !== "string") throw new Error("Nosana sign-in: registration returned no client ID");

			const url = new URL(endpoints.authorize);
			url.search = new URLSearchParams({
				response_type: "code",
				client_id: clientId,
				redirect_uri: callback.redirectUri,
				scope: SCOPES,
				state,
				prompt: "consent", // Needed for a refresh token (offline_access).
				code_challenge: createHash("sha256").update(verifier).digest("base64url"),
				code_challenge_method: "S256",
			}).toString();
			interaction.notify({
				type: "auth_url",
				url: url.toString(),
				instructions: "Approve access in your browser. If the browser runs on another machine, paste the final URL here.",
			});

			const pasted = interaction
				.prompt({
					type: "manual_code",
					message: "Waiting for the browser. Or paste the redirect URL:",
					placeholder: `${callback.redirectUri}?code=...`,
					signal: manual.signal,
				})
				.then((input) => {
					if (!URL.canParse(input.trim())) throw new Error("Paste the full redirect URL, including code and state");
					return codeFromRedirect(new URL(input.trim()).searchParams, state);
				});
			pasted.catch(() => {}); // Rejects when the browser wins and the prompt is aborted.
			const stopped = new Promise<never>((_, reject) => {
				const fail = () => reject(new Error(interaction.signal.aborted ? "Login cancelled" : "Nosana sign-in timed out"));
				if (signal.aborted) fail();
				else signal.addEventListener("abort", fail, { once: true });
			});
			stopped.catch(() => {});
			const code = await Promise.race([callback.code, pasted, stopped]);

			const tokens = await postJson(
				endpoints.token,
				{
					body: new URLSearchParams({
						grant_type: "authorization_code",
						code,
						redirect_uri: callback.redirectUri,
						client_id: clientId,
						code_verifier: verifier,
					}),
				},
				signal,
			);
			return toCredential(tokens, clientId);
		} finally {
			manual.abort();
			callback.close();
		}
	}

	return {
		name: "Nosana account",
		loginLabel: "Sign in with Nosana",
		login,
		async refresh(credential, signal) {
			const clientId = String(credential.clientId);
			const tokens = await postJson(
				endpoints.token,
				{
					body: new URLSearchParams({
						grant_type: "refresh_token",
						refresh_token: credential.refresh,
						client_id: clientId,
					}),
				},
				signal,
			);
			return toCredential(tokens, clientId, credential.refresh);
		},
		async toAuth(credential) {
			return { apiKey: credential.access };
		},
	};
}
