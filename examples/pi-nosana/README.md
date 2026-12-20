# pi-nosana

Run [Pi](https://pi.dev) on GPUs you rent from [Nosana](https://nosana.com). Pick an open model, approve the price, and Pi switches to it when it is online. When you quit or stop using it, the GPU is stopped.

## Install

```bash
pi install /path/to/pi-nosana   # from this repo: ./examples/pi-nosana
pi
```

Then, inside Pi:

1. `/login nosana` and choose **Sign in with Nosana** (opens your browser) or paste an API key. `NOSANA_API_KEY` works too.
2. `/nosana deploy` and choose a model, a GPU and a time limit. You see the maximum cost before anything starts.
3. Keep working. Starting takes minutes, because the host has to load the image and the model. Pi switches when the model is online and loaded onto the GPU.

## Commands

| Command | What it does |
|---|---|
| `/nosana` | Menu with everything below |
| `/nosana deploy [search]` | Deploy a model template and switch Pi to it |
| `/nosana use` | Switch to any model that is online in your account |
| `/nosana status` | Live deployments, endpoints and credits |
| `/nosana logs [id]` | Events and container output |
| `/nosana stop [id]` | Stop a deployment |

Models that are online also appear in `/model` as `nosana/<model>`, including ones you deployed from the dashboard.

The agent gets four tools, `nosana_catalog`, `nosana_deploy`, `nosana_status` and `nosana_stop`, so you can ask things like "start ComfyUI on the cheapest GPU that fits and give me the URL". It can deploy any Nosana template or its own job definition.

## What protects your credits

- Every deployment asks you first and shows the hourly price, the maximum cost and your balance.
- **Quit:** deployments you started with "stop when I quit" are stopped when Pi exits.
- **Idle:** model deployments stop after 15 minutes without use. Change it with `pi --nosana-idle 30`; `0` turns it off.
- **Time limit:** Nosana enforces it on its side, so it also holds if Pi crashes or loses its connection.
- In print and JSON mode Pi cannot ask, so deploying is refused unless you pass `--nosana-allow-deploy`. Those deployments run until you stop them or the time limit ends them.

Idle time is measured in the Pi process that started the deployment. If something else uses the same endpoint, choose "keep it running".

## What to know about security

- The GPU host is someone else's machine. Your prompts and code go to it when you use the model.
- Your Nosana credential is never sent to that host; a test covers this.
- Endpoints are public URLs. Templates that take an API key get a random one; the Ollama and Basalt templates have no key, so anyone who learns the URL can use the model while it is up.

## Details

- Ollama templates get a 32K context unless the template sets one, because Ollama's smaller default cuts off an agent's system prompt without an error. The model also stays loaded until the deployment stops.
- Only premium GPU markets are offered; Nosana does not publish prices for community markets.
- `pi -p` and `--list-models` use the model list from the last interactive session. Start Pi once after signing in.
- Pi shows $0 per token for these models. You pay per GPU hour, shown in the footer.

## Development

```bash
npm install
npm test
npm run typecheck
pi -e .
```

| File | Contents |
|---|---|
| `src/index.ts` | Commands, tools, approval dialog, idle and quit handling |
| `src/provider.ts` | Pi model provider: finds online models, routes requests |
| `src/oauth.ts` | Sign in with Nosana (OAuth 2.1, PKCE, dynamic client registration) |
| `src/lifecycle.ts` | Waiting for a deployment, idle rules |
| `src/catalog.ts` | Templates, GPU choice, job definition preparation |
| `src/api.ts` | Nosana HTTP client |

Requires Pi 1.10 or newer. License: MIT.
