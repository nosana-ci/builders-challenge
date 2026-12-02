# Nosana building blocks

Almost every Nosana integration does the same four things. Learn them once, then wrap them in your platform's plugin format.

1. **Deploy**: create a deployment from a job definition (or from a ready-made template)
2. **Wait**: watch the deployment until its endpoint is `online`
3. **Call**: send requests to the endpoint URL (LLM templates expose an OpenAI-compatible API)
4. **Stop**: stop the deployment so it stops spending credits

A runnable version of all four is in [`examples/deploy-llm`](../examples/deploy-llm).

---

## Authentication

| Your plugin is… | Use |
|---|---|
| For yourself, or the user pastes a key into settings | **API key**: `Authorization: Bearer nos_...` (create at [deploy.nosana.com](https://deploy.nosana.com) → Account → API Keys) |
| Published, with users connecting their own Nosana account | **OAuth 2.1**: authorize at `https://api.nosana.com/auth/oauth/auth`, token at `https://api.nosana.com/auth/oauth/token`. Request only the scopes you need: `deployments:read`, `deployments:write`, `credits:read`, `jobs:read`, `jobs:write` |

Never ship a key inside your plugin, and never log one.

---

## TypeScript: `@nosana/kit`

```bash
npm install @nosana/kit   # Node >= 20.18
```

```ts
import { createNosanaClient, NosanaNetwork } from '@nosana/kit';

const client = createNosanaClient(NosanaNetwork.MAINNET, {
  api: { apiKey: process.env.NOSANA_API_KEY },
});

// 1. Deploy
const deployment = await client.api.deployments.create({
  name: 'my-plugin-job',
  market: '97G9NnvBDQ2WpKu6fasoMsAKmfj63C9rhysJnkeWodAf', // RTX 4090
  replicas: 1,
  timeout: 60,          // MINUTES, and at least 60 for credit-paid deployments
  strategy: 'SIMPLE',
  autostart: true,
  job_definition: jobDefinition,
});

// 2. Wait: `online` is the readiness signal, don't poll the URL yourself
const sub = deployment.stream({
  onEndpoint: (e) => { if (e.online) { console.log('ready at', e.url); sub.close(); } },
});

// 3. Call: e.g. `${url}/v1/chat/completions` for an OpenAI-compatible LLM

// 4. Stop
await deployment.stop();
```

## Any language: HTTP

All routes are on one gateway, `https://api.nosana.com`. The [OpenAPI spec](https://api.nosana.com/openapi.json) is generated from the running services and is the source of truth for request and response shapes. You can browse it at [api.nosana.com/docs](https://api.nosana.com/docs).

| Step | Route |
|---|---|
| List templates | `GET /templates/` (each has a `jobDefinition` you can deploy as-is) |
| Validate a job definition | `POST /deployments/validate` |
| Deploy | `POST /deployments/create` |
| Status and endpoints | `GET /deployments/{id}`: `endpoints[]` with `url` and `online` |
| Live updates (SSE) | `GET /deployments/{id}/stream` |
| Logs | `GET /deployments/{id}/jobs`, then `GET /deployments/{id}/jobs/{job}` |
| Why isn't it starting? | `GET /deployments/{id}/events` |
| Stop | `POST /deployments/{id}/stop` |
| Credit balance | `GET /credits/balance` |
| Markets and prices | `client.api.markets.list()` in the SDK; see the spec for the HTTP route |

```bash
curl -s https://api.nosana.com/deployments/$ID \
  -H "Authorization: Bearer $NOSANA_API_KEY"
```

---

## Things that catch people out

- **Timeouts are in minutes for deployments** (seconds for the lower-level jobs API). Credit-paid deployments need **≥ 60**. Anything less is accepted at create time, but every job listing then fails while the status still shows `RUNNING`.
- **`RUNNING` ≠ serving.** Check `endpoints[].online`. If it never comes up, read `/events` first: a repeating `JOB_LIST_ERROR` means nothing was ever scheduled.
- **Startup takes minutes, not seconds.** The host pulls the image and then your model. Give the user progress, not a spinner that times out after 30s.
- **Add a health check** on the exposed port, so `online` only turns true once your service actually answers (see `examples/deploy-llm/job-definition.json`). Every health check needs a `continuous` field.
- **Bind `0.0.0.0`** inside the container, not `127.0.0.1`.
- **Stop what you start.** A plugin that leaves deployments running drains users' credits. Make stopping easy, or stop automatically.
- **Market addresses can change.** Fetch them with `markets.list()` instead of hardcoding them in a published plugin.
