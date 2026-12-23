# Plug Nosana In: the Nosana Builders' Challenge

![](./assets/banner.jpg)

Build a Nosana plugin or integration for the AI agent or automation tool you already use (Hermes, n8n, OpenClaw, Mastra, or any other) and give it access to decentralized GPU compute. Ship something people can install, and win.

> **Prizes:** TBD · **Timeline:** TBD (start) → TBD (submission deadline) → TBD (winners announced)

---

## The challenge

AI agents are getting app stores. Hermes, n8n, OpenClaw and others now have plugin marketplaces where anyone can add a new ability to their agent. This challenge is about making Nosana one of those abilities.

**Your mission:** build a plugin, skill, node or integration that connects Nosana's GPU network to a tool developers use every day. Pick the tool _you_ already use. When you're done, a user should be able to run inference, deploy a model or launch a GPU job on Nosana straight from their agent or workflow.

### Example ideas

**Agents**

- A **Hermes agent plugin** that deploys a Nosana template (e.g. an LLM or ComfyUI) when you ask for it in chat and returns the endpoint
- An **OpenClaw skill** on ClawHub that lets the agent rent a GPU, run a job and report the cost
- A **Mastra tool/integration** that uses a Nosana deployment as its model provider
- A **Vercel AI SDK provider** or **LiteLLM provider** that starts a model on Nosana on first use and routes requests to it
- **LangChain or CrewAI tools** that let an agent hand heavy work (fine-tuning, batch transcription, image generation) to a Nosana GPU and pick up the results

**Workflow automation**

- An **n8n community node** that sends a workflow step to a model running on Nosana
- A **Dify or Flowise plugin** that adds Nosana-hosted models as a model provider, with deploy and stop built in
- A **Zapier or Make app** that runs a GPU job (e.g. Whisper transcription of a new file in Drive) and posts the result
- A **scheduled workflow** that spins up a GPU at night, runs a batch (embeddings, image upscaling, video rendering) and shuts it down again

**Developer tools**

- A **VS Code extension** that shows your running deployments, streams their logs and lets you stop them from the sidebar
- A **GitHub Action** that runs a GPU step in CI (model evals, GPU tests, benchmarks) on Nosana and reports the job ID
- A **Raycast extension** to launch a template, copy its endpoint and check your credit balance in a few keystrokes

**Creative and local-first tools**

- A **ComfyUI custom node** that sends heavy workflows to a Nosana GPU when your local card isn't enough
- An **Open WebUI function** that deploys a model on Nosana on demand and adds it to the model picker
- An **Obsidian plugin** that runs summarization or embeddings for your vault on a Nosana-hosted model

**Your own idea**, for any agent framework, IDE assistant or automation platform with a plugin system

There is no required framework and no required language. Use what your target platform uses.

---

## What we look for

| Criterion                    | What it means                                                                                                                                                                                                               |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **It works end to end**      | It runs real jobs on Nosana, not mocks                                                                                                                                                                                      |
| **It goes deep with Nosana** | The deeper the integration, the more points you score: users sign in with **Nosana OAuth** instead of pasting an API key, live status and logs, cost and credit balance, automatic cleanup, templates, choice of GPU market |
| **It's useful**              | Something people would actually install                                                                                                                                                                                     |
| **It's easy to install**     | Clear README, setup steps and a short demo video                                                                                                                                                                            |
| **It reaches people**        | Bonus points if it is published in the platform's marketplace or merged upstream                                                                                                                                            |

<!-- TODO: weights per criterion, judges -->

---

## What to submit

- Public GitHub repo
- 2–3 minute demo video
- Nosana deployment or job ID(s) showing it ran on the network
- Marketplace listing or upstream PR link (if any)

Copy [`submission_checklist.md`](./submission_checklist.md) into your repo and fill it in. It lists every field we check.

Submission link: **TBD**

---

## Get started

1. **Claim your builder credits.** <!-- TODO: claim URL and credit amount per builder -->
2. **Create an API key** at [deploy.nosana.com](https://deploy.nosana.com) → Account → API Keys. Keys start with `nos_`. Keep the key in an environment variable and never commit it.
3. **Learn the building blocks.** [`docs/nosana-building-blocks.md`](./docs/nosana-building-blocks.md) covers the few Nosana calls almost every integration needs: deploy, wait until it's online, call the endpoint, stop.
4. **Run the example.** [`examples/deploy-llm`](./examples/deploy-llm) deploys an LLM on Nosana, waits until it is ready and sends it a chat request through its OpenAI-compatible API. Start from it or read it for reference.
5. **Pick your platform** and wrap those calls in its plugin format. See [`docs/platforms.md`](./docs/platforms.md) for pointers.

### Build with the Nosana MCP server

Nosana runs an MCP server at `https://api.nosana.com/mcp`. Connect it to your coding agent (Claude Code, Cursor, Codex, or any MCP client) and the agent can search the Nosana docs, browse GPU markets and templates, create and stop deployments, read job logs and check your credits for you while you build. Sign in with your Nosana account when the client asks.

In Claude Code:

```bash
claude mcp add --transport http nosana https://api.nosana.com/mcp
```

For other clients, see [learn.nosana.com/mcp/intro](https://learn.nosana.com/mcp/intro).

New to Nosana? Start at [learn.nosana.com](https://learn.nosana.com).

---

## Repository layout

```
├── README.md                     # This page
├── submission_checklist.md       # Template: copy into your project repo
├── docs/
│   ├── nosana-building-blocks.md # Deploy → wait → call → stop, in TypeScript and over HTTP
│   └── platforms.md              # Where each plugin ecosystem documents its plugin format
└── examples/
    └── deploy-llm/               # Runnable TypeScript example using @nosana/kit
```

---

## Resources

- [Nosana docs](https://learn.nosana.com)
- [Nosana dashboard](https://deploy.nosana.com): deployments, credits, API keys
- [`@nosana/kit`](https://www.npmjs.com/package/@nosana/kit): TypeScript SDK
- [Nosana API reference](https://api.nosana.com/docs) (OpenAPI spec at `https://api.nosana.com/openapi.json`)
- [Nosana Explorer: markets](https://explore.nosana.com/markets): live GPU availability

## Live sessions and support

We run live sessions on Discord during the challenge. <!-- TODO: session schedule -->

- [Nosana Discord](https://nosana.com/discord)
- X: [@nosana_ai](https://x.com/nosana_ai)
- Open an issue in this repo if something here is wrong or unclear

## License

[MIT](./LICENSE)
