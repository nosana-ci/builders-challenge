# Platforms

Pointers for the platforms named in the challenge. You are not limited to these: any agent framework, IDE assistant or automation tool with a plugin system counts.

Each platform's own docs are the authority on its plugin format. Read them before you start; the notes below are only a starting point.

## Hermes agent

- Repo: [github.com/NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent)
- Docs: [hermes-agent.nousresearch.com/docs](https://hermes-agent.nousresearch.com/docs)
- Idea: a tool or skill that deploys a Nosana template when the user asks for it in chat, reports progress while it starts, and returns the endpoint.

## n8n

- Building nodes: [docs.n8n.io/integrations/creating-nodes](https://docs.n8n.io/integrations/creating-nodes/overview/)
- Community nodes: [docs.n8n.io/integrations/community-nodes](https://docs.n8n.io/integrations/community-nodes/)
- Community nodes are npm packages, so publishing to npm and getting listed is how it "reaches people".
- Idea: a "Nosana" node with credentials for an API key, with operations like *Deploy template*, *Wait until online*, *Chat completion* and *Stop deployment*.

## OpenClaw / ClawHub

- Docs: [docs.openclaw.ai](https://docs.openclaw.ai) (skills: [docs.openclaw.ai/tools/skills](https://docs.openclaw.ai/tools/skills))
- Marketplace: [clawhub.ai](https://clawhub.ai)
- Idea: a skill that lets the agent rent a GPU, run a job, report the cost and clean up after itself.

## Mastra

- Docs: [mastra.ai/docs](https://mastra.ai/docs) (tools: [mastra.ai/docs/agents/using-tools](https://mastra.ai/docs/agents/using-tools))
- Idea: a Nosana model provider that uses a deployment's OpenAI-compatible endpoint, and/or tools for deploying and stopping GPU workloads from inside an agent.

## Anything else

Claude Code / MCP servers, LangChain, CrewAI, Dify, Flowise, Zapier, VS Code extensions, Raycast… If it has a plugin system, it qualifies. Tell us in your `submission_checklist.md` how users install it.
