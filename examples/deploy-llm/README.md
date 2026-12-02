# Example: deploy an LLM and call it

Deploys a small LLM (Gemma 3 4B via Ollama) on an RTX 4090 on Nosana, waits until it serves, sends one chat request through its OpenAI-compatible API, and stops the deployment.

```bash
npm install
NOSANA_API_KEY=nos_... npm start
```

| Env var | Default | Purpose |
|---|---|---|
| `NOSANA_API_KEY` | (required) | From [deploy.nosana.com](https://deploy.nosana.com) → Account → API Keys |
| `NOSANA_MARKET` | RTX 4090 market | GPU market address |
| `KEEP_RUNNING` | unset | Set to `1` to leave the deployment up, for example to point your plugin at it |

It runs for a few minutes, mostly while the host pulls the image and the model, and spends a small amount of credits. The deployment ID it prints is the kind of evidence `submission_checklist.md` asks for.

## Files

- `job-definition.json`: what runs. Ollama on port 11434 with an HTTP health check that only passes once the model is pulled, so `online` means "ready to answer".
- `deploy.ts`: validate → deploy → wait for `online` → call → stop.
