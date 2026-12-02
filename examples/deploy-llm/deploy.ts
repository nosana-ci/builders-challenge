/**
 * Plug Nosana In: deploy an LLM on Nosana, wait until it serves, call it, stop it.
 *
 * These four steps are the core of most Nosana integrations. Wrap them in
 * whatever plugin format your platform uses (a tool, a node, a skill, ...).
 *
 *   NOSANA_API_KEY=nos_... npm start
 *   NOSANA_API_KEY=nos_... KEEP_RUNNING=1 npm start   # leave the deployment up
 */
import { readFileSync } from 'node:fs';
import { createNosanaClient, NosanaNetwork, validateJobDefinition } from '@nosana/kit';

const apiKey = process.env.NOSANA_API_KEY;
if (!apiKey) throw new Error('Set NOSANA_API_KEY (deploy.nosana.com → Account → API Keys)');

// RTX 4090 market. List markets with `client.api.markets.list()`; addresses can change.
const MARKET = process.env.NOSANA_MARKET ?? '97G9NnvBDQ2WpKu6fasoMsAKmfj63C9rhysJnkeWodAf';
const MODEL = 'gemma3:4b-it-qat';
const OP_ID = 'llm';

const client = createNosanaClient(NosanaNetwork.MAINNET, { api: { apiKey } });

// 1. Validate the job definition before spending credits.
const raw = JSON.parse(readFileSync(new URL('./job-definition.json', import.meta.url), 'utf8'));
const validation = validateJobDefinition(raw);
if (!validation.success) {
  throw new Error(
    'Invalid job definition:\n' +
      validation.errors.map((e) => `  ${e.path}: expected ${e.expected}`).join('\n'),
  );
}

// 2. Deploy. Credit-paid deployments need a timeout of at least 60 minutes.
const deployment = await client.api.deployments.create({
  name: `plug-nosana-in-${Date.now()}`,
  market: MARKET,
  replicas: 1,
  timeout: 60,
  strategy: 'SIMPLE',
  autostart: true,
  job_definition: validation.data,
});
console.log(`Deployment ${deployment.id} created (${deployment.status})`);

// 3. Wait until the endpoint is online. With a health check declared, `online`
//    only turns true after the model has been pulled and answers.
const url = await new Promise<string>((resolve, reject) => {
  const timer = setTimeout(() => {
    sub.close();
    reject(new Error('Endpoint not online after 15 minutes; check deployment.getEvents()'));
  }, 15 * 60_000);
  const sub = deployment.stream({
    onEndpoint: (e) => {
      console.log(`  endpoint ${e.opId}:${e.port} online=${e.online}`);
      if (e.opId === OP_ID && e.online) {
        clearTimeout(timer);
        sub.close();
        resolve(e.url);
      }
    },
    onDeployment: (e) => {
      console.log(`  deployment status ${e.status}`);
      if (['ERROR', 'STOPPED', 'INSUFFICIENT_FUNDS'].includes(e.status)) {
        clearTimeout(timer);
        sub.close();
        reject(new Error(`Deployment entered ${e.status}`));
      }
    },
    onError: (err) => console.warn('  stream error (retrying):', err),
  });
});
console.log(`Online at ${url}`);

// 4. Call it. Ollama serves an OpenAI-compatible API under /v1, so any
//    OpenAI-compatible client or model provider can point at `${url}/v1`.
const res = await fetch(`${url}/v1/chat/completions`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: MODEL,
    messages: [{ role: 'user', content: 'In one sentence: what is Nosana?' }],
  }),
});
const body = (await res.json()) as { choices?: { message: { content: string } }[] };
console.log('Model says:', body.choices?.[0]?.message.content ?? body);

// 5. Stop it, unless asked to keep it running. Stopped deployments stop spending credits.
if (process.env.KEEP_RUNNING) {
  console.log(`Left running. Stop it later from deploy.nosana.com (deployment ${deployment.id}).`);
} else {
  await deployment.stop();
  console.log(`Stopped deployment ${deployment.id}. Put this ID in your submission_checklist.md.`);
}
