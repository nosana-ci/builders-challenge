# Example plugin ideas for "Plug Nosana In"

Internal working notes, researched 16 Dec 2026. Not part of the participant docs.

Purpose: choose one example plugin to build as the reference for the challenge.

How to read the figures: effort is an estimate, not a measurement. Marketplace sizes and review times mostly come from third-party sources and should be checked before they are repeated anywhere public.

## What already exists for Nosana

- Hosted MCP server at `https://api.nosana.com/mcp` (OAuth, one tool per API endpoint).
- Official Agent Skill, installable in Claude Code from `nosana-ci/nosana-kit` (documentation only).
- Community MCP server: `SohniSwatantra/nosana-mcp` (stdio, API key).
- A V4 submission (LPCLI) shipped an ElizaOS plugin with a Nosana integration.
- Nothing found for n8n, Dify, Hermes, OpenClaw, OpenCode, Pi, VS Code, ComfyUI (registry search returned 0), Chrome Web Store, Firefox Add-ons, Raycast or Obsidian.

## Shortlist

| # | Idea | What the user gets | Effort | Main risk |
|---|---|---|---|---|
| 1 | Browser extension: deployment meter + "Run on Nosana" (Chromium and Firefox) | Toolbar badge with running deployments and cost per hour; popup to deploy a template, copy the endpoint and stop. Second step: a "Run on Nosana" button on Hugging Face model pages. | 3–5 days | Mapping a Hugging Face model to a template and GPU market |
| 2 | Browser extension: Nosana backend for the browser's own AI | One click deploys an LLM, then shows the exact fields to paste into Brave Leo, Firefox Smart Window or Page Assist. Stops when idle. | 2–4 days | Idle detection; the settings step is copy-paste |
| 3 | n8n community node | "Deploy and wait" node with live template and market dropdowns, a stop operation and a batch workflow template. | 2–3 days | Verified nodes allow no runtime dependencies, so no `@nosana/kit` |
| 4 | Open WebUI pipe | Nosana templates appear in the model picker. The first message starts the GPU and shows progress; the deployment stops when idle. | 0.5–1.5 days | Chat blocks during cold start; OAuth is awkward there |
| 5 | Hermes or OpenClaw model-provider plugin | The agent itself runs on a Nosana deployment that starts on demand. | 1–3 days | Fast-moving plugin APIs |
| 6 | VS Code / Open VSX model provider | Open-weight models in the chat model picker, with a status-bar cost meter and stop. | 2–4 days | Unverified whether Cursor and Windsurf honour the provider API |
| 7 | Claude Code plugin with a deployment monitor | Pushes "endpoint live" and "credits low" into the session, plus a cost guard. | 0.5–1 day | Monitors are experimental; RunPod already ships the basic bundle |
| 8 | ComfyUI "Run on Nosana" sidebar | Sends the local workflow to a Nosana ComfyUI deployment and pulls the outputs back. | 3–6 days | Custom nodes and models must match on the remote side |
| 9 | Obsidian "Transcribe on Nosana" | Starts Whisper, transcribes queued files into notes, then shuts down. | 1–2 days | Hard to stand out among 11,000+ plugins |
| 10 | GitHub Action | Deploys on push and comments the endpoint and hourly cost on the PR. | 1 day | Low novelty |

| 11 | Pi package that also runs in oh-my-pi (omp) | `pi install npm:pi-nosana` adds Nosana as a model provider, a `/nosana` command (deploy, status, cost, stop) and auto-stop on idle. The same package loads in omp. | 1–2 days | omp only partly supports Pi packages; anything that customises Pi's UI breaks there |
| 12 | OpenCode plugin | Tools to deploy and stop, a sidebar panel with deployments, logs and spend, and the deployment registered as a model. | 1–2 days | Plugin API was recently reshaped; provider hooks not verified |

Efforts for 1 and 2 are my own estimates; the others come from the research.

## Agent harnesses ranked

Measured 17 Dec 2026. Stars are from the GitHub API. Downloads are last-week counts from the npm API (PyPI for Hermes) and include CI and automated installs, so they overstate people.

| Harness | Stars | Weekly downloads | How a plugin extends it | Can Nosana be the model backend? |
|---|---|---|---|---|
| OpenClaw | 396k | 1.6M | Plugins (JS/TS), skills on ClawHub | Yes, provider plugin |
| Hermes Agent | 274k | 61k (PyPI) | Python plugins, skills, catalog | Yes, provider plugin |
| OpenCode | 234k | 3.5M | TypeScript plugins on npm | Likely; provider hooks not verified |
| Claude Code | 160k | 14.8M | Plugins, skills, hooks, MCP, monitors | No, tools only |
| Codex CLI | 139k | 33.2M | Plugins (skills + MCP) | No, tools only |
| Pi | 128k | 10.3M | TypeScript extensions, packages via `pi install` | Yes, `registerProvider` |
| Gemini CLI | 110k | 0.6M | Extensions; platform in transition | Not researched |
| OpenHands | 96k | — | Not researched | Not researched |
| Cline | 72k | 73k | MCP and skills only | No plugin route |
| Goose | 58k | — | MCP servers, recipes | No plugin route |
| Aider | 51k | — | No plugin system; last push May 2026 | Config only |
| oh-my-pi (omp) | 41k | 0.4M | TypeScript extensions, npm plugins, Claude Code-format marketplace; loads many Pi packages | Config (`models.yml`); in code not verified |
| Qwen Code | 31k | 0.4M | Not researched | Not researched |
| Crush | 30k | 6k | Not researched | Not researched |
| Kilo Code | 28k | 49k | Not researched | Not researched |
| Copilot CLI | 12k | 2.5M | Plugins (`/plugin`) | No, tools only |
| Roo Code | 24k | — | Archived 15 May 2026 | — |

**Most valuable for a Nosana plugin:** OpenClaw, Hermes, Pi and OpenCode. They are the large harnesses whose users choose their own model, and a plugin there can make Nosana the model the agent runs on.

**High reach, shallow fit:** Claude Code, Codex and Copilot CLI. The model is fixed, so Nosana can only be a tool the agent calls, and RunPod already ships that bundle.

**Best value for effort:** Pi. It has the third-highest download count, no review gate, a documented provider API with an OAuth example, and the package can also load in omp.

**omp on its own:** smaller, but growing fast (fork started 31 Dec 2025). Its registry at omppackages.com labels packages "works", "broken" or "built for omp", so a tested Nosana package would stand out. A Rust rewrite was reported in August 2026; the README still describes TypeScript extensions.

## Recommendation

Build idea 1, with idea 2 as a feature of the same extension.

- **Depth:** it covers the path the judging table rewards: OAuth, markets, template deploy, live status, cost, auto-stop.
- **No backend:** Connect with Nosana supports browser apps with only a Client ID.
- **Gap:** popular "bring your own endpoint" extensions such as Page Assist (about 300K Chrome users) assume an endpoint is already running. None was found that starts a GPU or shuts it down.
- **Leaves the named targets to entrants:** n8n, Hermes, OpenClaw and Mastra are the platforms the README names.

Alternatives: idea 4 is the fastest working example. Idea 3 has the widest reach in the challenge's own audience.

## To check before building the extension

- **OAuth redirect URLs:** whether Connected Apps accepts `https://<extension-id>.chromiumapp.org/` and Firefox's equivalent from `identity.getRedirectURL()`. Fallback: pasting a `nos_` key, which costs the OAuth points.
- **Endpoint auth and URL:** whether a deployment's endpoint needs a token and whether its URL stays stable across restarts. Idea 2 depends on this.
- **Server-side timeout:** browser alarms do not fire while the browser is closed, so auto-stop also needs the deployment's own timeout set at creation.

## Browser extension notes

- **Framework:** WXT builds one codebase for Chromium and Firefox and is actively maintained. Plasmo's last release was May 2025.
- **Background work:** Chrome uses a service worker that dies after 30 s idle; Firefox uses an event page. Poll with a 30–60 s alarm and keep state in `storage.local`.
- **Side UI:** `sidePanel` on Chromium, `sidebar_action` on Firefox.
- **Permissions:** use `activeTab` plus optional host permissions, not `<all_urls>`. Broad permissions slow store review.
- **Streaming:** stream LLM replies from the popup or side panel page, not the service worker.
- **Stores:** Chrome Web Store has a $5 one-off fee and review takes days to weeks. Firefox Add-ons is free; listed review was reported as backed up in 2026, while unlisted signing takes minutes.
- **Demo without a store:** "Load unpacked" in Chromium, `about:debugging` or a signed unlisted `.xpi` in Firefox.
- **Browser AI that accepts a custom OpenAI-compatible endpoint:** Brave Leo (confirmed on Brave's blog) and Firefox Smart Window (from search snippets only). Chrome's built-in AI is on-device only.

## More browser extension ideas

- **Ask this page:** side panel to chat with or summarise the current tab on your own GPU. Duplicates Page Assist, and cold start is the first thing the user feels.
- **Right-click image → upscale / remove background** through a ComfyUI template. Medium to high risk: workflow JSON, image permissions, cold start.
- **Transcribe this tab** with Whisper. High risk: tab capture is Chrome-specific.
- **YouTube / long-article summariser** with no login or quota. Transcript scraping is brittle.
- **"Deploy to Nosana" on GitHub repos** with a Dockerfile or job definition. High risk: arbitrary repos rarely just run.
- **WebMCP bridge** exposing deploy, stop and status tools to browser agents. Origin trial only, no mainstream consumer yet.

## More ideas by ecosystem

### Agent harnesses

- **omp-native extension:** the Pi package (idea 11) plus omp-only extras such as a listing in its Claude Code-format marketplace and a "built for omp" entry on omppackages.com.
- **Copilot CLI plugin:** skills plus the hosted MCP. Reach through GitHub's plugin system; same thin-wrapper problem as the portable bundle.
- **Cross-harness Agent Skill upgrade:** extend the official skill with scripts (deploy, wait, stop) so it works in every SKILL.md client, including omp, which reads `.claude` and `.agents` folders.
- **Portable Agent Plugins bundle:** skills plus the hosted MCP for Codex, Cursor and others. Widest reach, thinnest wrapper; this is what RunPod already ships.
- **Hermes or OpenClaw media provider:** registers ComfyUI and Whisper templates as the agent's image and transcription backend.
- **OpenCode plugin with a TUI panel:** deployments, logs and spend, with one key to stop.
- **Cost-guard hook pack (Claude Code, Hermes):** intercepts create and start calls, shows estimated credits per hour, enforces a budget, offers to stop leftovers at session end.

### Workflow automation and frameworks

- **n8n trigger node:** fires on deployment state changes or low credit balance.
- **Dify model plugin:** lists running deployments as selectable models. Marketplace by PR; review time unknown.
- **Dify tool + trigger plugin:** launch a ComfyUI or Whisper job, with "deployment ready" as a workflow trigger.
- **Activepieces piece:** every action is also exposed as an MCP tool, so one build serves workflows and agents.
- **Vercel AI SDK / Mastra provider with lifecycle:** `nosana('template-id')` finds or creates a deployment, waits, proxies calls and scales to zero when idle.
- **Home Assistant integration:** conversation agent on a Nosana LLM, a switch per deployment, a credit balance sensor. Niche overlap.

### Editors, desktop apps and creative tools

- **Raycast / Vicinae extension:** menu-bar burn rate and credits, deploy a template, copy endpoint, stop all. Raycast cannot be developed on Linux.
- **Krita AI Diffusion connector:** a "Nosana" entry that provisions a ComfyUI server, as an existing RunPod fork does. Needs an image with the required node packs.
- **Discord `/imagine` and `/ask` bot:** defers the reply, starts a shared deployment on first use, shuts down when the channel goes idle.

### Poor fits

- **Flowise:** repo reported archived on 13 Aug 2026.
- **Zapier and Make:** public listing takes weeks, and Zapier expects the company itself to publish.
- **OpenRouter:** provider application, not a plugin.
- **JetBrains, Zed, A1111/Forge, Figma, Blender:** no provider API, stalled ecosystem, or no matching Nosana template.

## Follow-ups for the challenge repo

- `README.md` and `docs/platforms.md` list Flowise as an example target.
- `README.md` suggests "a Zapier or Make app"; entrants could only ship private apps there.

## Claims to verify before repeating

- Marketplace sizes: n8n (about 14.8k community nodes), Dify (about 1,050 plugins), Comfy Registry (7,008 packs), Obsidian (11,779 plugins), Pi (5,906 packages).
- Review lead times for every marketplace.
- Third-party-only reports: Cursor renamed, Goose directory closed to new listings, Gemini CLI replaced by Antigravity CLI. (Roo Code is confirmed archived on GitHub.)
- Whether an omp extension can register a model provider in code, and how much of a Pi package omp loads unchanged.
- Firefox Smart Window custom-endpoint details (Mozilla's support page would not load).

## Main sources

- Nosana: https://learn.nosana.com/connect/ · https://learn.nosana.com/mcp/intro.html · https://learn.nosana.com/agents/skill
- n8n community nodes: https://docs.n8n.io/connect/create-nodes/deploy-your-node/submit-community-nodes
- Dify plugins: https://docs.dify.ai/en/develop-plugin/getting-started/choose-plugin-type
- Flowise end of life: https://github.com/FlowiseAI/Flowise/discussions/6727
- Hermes plugins: https://hermesagent.com/docs/user-guide/features/plugins
- OpenClaw plugins: https://docs.openclaw.ai/tools/plugin
- Claude Code plugins: https://code.claude.com/docs/en/plugins/manifest-reference
- RunPod plugin bundle: https://github.com/runpod/runpod-plugins-official
- Chrome service worker lifecycle: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- Extension identity API: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/identity
- Chrome Web Store review: https://developer.chrome.com/docs/webstore/review-process
- Firefox add-on policies: https://extensionworkshop.com/documentation/publish/add-on-policies/
- WXT: https://wxt.dev/guide/resources/compare
- Brave Leo custom models: https://brave.com/blog/byom-nightly/
- Page Assist: https://chromewebstore.google.com/detail/page-assist-a-web-ui-for/jfgfiigpkhlkbnfnbobbkinehhfdhndo
- VS Code model provider: https://code.visualstudio.com/api/extension-guides/ai/language-model-chat-provider
- Open WebUI plugins: https://docs.openwebui.com/reference/plugins/events/
- Comfy Registry: https://docs.comfy.org/registry/publishing
