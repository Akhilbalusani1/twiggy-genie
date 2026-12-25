import { createServer, type Server, type ServerResponse } from 'node:http';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

/** A stand-in for the model host: the first model hangs, the second is out of quota, the third answers. */
let host: Server;
const asked: string[] = [];
const answer = (res: ServerResponse) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'hello' } }] })}\n\ndata: [DONE]\n\n`);
};
beforeAll(async () => {
  host = createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => { body += d.toString(); });
    req.on('end', () => {
      const { model } = JSON.parse(body) as { model: string };
      asked.push(model);
      if (model === 'stuck') return;
      if (model === 'overloaded' && asked.filter((m) => m === model).length === 1) { res.writeHead(503).end(); return; }
      if (model === 'slow' && asked.filter((m) => m === model).length < 3) { setTimeout(() => answer(res), 450); return; }
      if (model === 'used-up') { res.writeHead(429, { 'content-type': 'application/json' }).end('{"error":{"message":"quota per day"}}'); return; }
      answer(res);
    });
  });
  await new Promise<void>((r) => host.listen(0, r));
});
afterAll(() => { host.closeAllConnections(); host.close(); });

it('moves on from a stuck model and a used-up one, and does not ask them again straight away', async () => {
  const { openaiCompatible } = await import('../apps/server/src/agent/providers');
  const { port } = host.address() as { port: number };
  const provider = openaiCompatible('test', 'none', `http://127.0.0.1:${port}/v1`, ['stuck', 'used-up', 'works'], 300);
  const ask = () => provider.startTurn({ system: '', tools: [], history: [], userMessage: 'hi', signal: new AbortController().signal, onText: vi.fn() }).next();
  expect((await ask()).text).toBe('hello');
  expect(provider.model).toBe('works');
  expect((await ask()).text).toBe('hello');
  expect(asked).toEqual(['stuck', 'used-up', 'works', 'works']);
});

it.each(['overloaded', 'slow'])('recovers when the only model is %s at first', async (model) => {
  const { openaiCompatible } = await import('../apps/server/src/agent/providers');
  const { port } = host.address() as { port: number };
  const turn = openaiCompatible('test', 'none', `http://127.0.0.1:${port}/v1`, [model], 300).startTurn({ system: '', tools: [], history: [], userMessage: 'hi', signal: new AbortController().signal, onText: vi.fn() });
  expect((await turn.next()).text).toBe('hello');
}, 20_000);
