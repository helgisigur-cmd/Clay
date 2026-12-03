import { COMMANDS, type Clay } from './clay';
import type { GlbFile } from './exportGlb';
import { guideForClaude, runScript } from './script';

/**
 * The browser end of the Clay MCP server (public/clay-mcp.mjs). While on, Clay
 * asks the server on this computer for the next thing Claude wants done,
 * does it with the same commands as the buttons, and sends the answer back.
 */

export const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:41847';

export type BridgeStatus = 'off' | 'looking' | 'connected';

interface Job {
  id: number;
  tool: 'run' | 'script' | 'help';
  args: Record<string, unknown>;
}

export class Bridge {
  status: BridgeStatus = 'off';
  onStatus: ((s: BridgeStatus) => void) | null = null;
  /** Called after each job, e.g. to show what Claude did. */
  onJob: ((summary: string, error?: string) => void) | null = null;
  private running = false;
  private abort: AbortController | null = null;

  constructor(private clay: Clay, private url = DEFAULT_BRIDGE_URL, private fetchFn: typeof fetch = (...a) => fetch(...a)) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.setStatus('looking');
    void this.loop();
  }

  stop(): void {
    this.running = false;
    this.abort?.abort();
    this.setStatus('off');
  }

  private setStatus(s: BridgeStatus): void {
    if (this.status === s) return;
    this.status = s;
    this.onStatus?.(s);
  }

  private async loop(): Promise<void> {
    let failures = 0;
    while (this.running) {
      try {
        this.abort = new AbortController();
        if (this.status !== 'connected') {
          // A quick hello first, so "connected" shows at once (the next call waits for work).
          const hello = await this.fetchFn(`${this.url}/status`, { signal: this.abort.signal, cache: 'no-store' });
          if (!hello.ok) throw new Error('not the Clay server');
          this.setStatus('connected');
        }
        const res = await this.fetchFn(`${this.url}/next`, { signal: this.abort.signal, cache: 'no-store' });
        if (res.status === 409) {
          // Another Clay window took over.
          this.stop();
          this.onJob?.('Another Clay window is now connected to Claude.', 'disconnected');
          return;
        }
        this.setStatus('connected');
        failures = 0;
        if (res.status !== 200) continue;
        const job = (await res.json()) as Job;
        const answer = await this.doJob(job);
        await this.fetchFn(`${this.url}/result`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(answer) });
      } catch {
        if (!this.running) return;
        this.setStatus('looking');
        failures++;
        // The server is not running (yet): try again, slowly.
        await new Promise((r) => setTimeout(r, Math.min(10_000, 1000 * failures)));
      }
    }
  }

  private async doJob(job: Job): Promise<{ id: number; ok: boolean; result?: unknown; error?: string }> {
    const label = job.tool === 'run' ? String(job.args.command) : job.tool;
    try {
      const result = await this.perform(job);
      this.onJob?.(label);
      return { id: job.id, ok: true, result };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.onJob?.(label, message);
      return { id: job.id, ok: false, error: message };
    }
  }

  private async perform(job: Job): Promise<unknown> {
    const clay = this.clay;
    if (job.tool === 'help') {
      return { guide: guideForClaude(clay), commands: [...COMMANDS.values()].map((c) => ({ name: c.name, usage: c.usage, summary: c.summary })) };
    }
    if (job.tool === 'script') {
      const r = await runScript(clay, String(job.args.script ?? ''));
      return { ...r, model: (clay.run('describe') as { text: string }).text };
    }
    const command = String(job.args.command);
    const result = await clay.run(command, (job.args.args as Record<string, unknown>) ?? {});
    if (command === 'export') {
      const file = result as GlbFile;
      return { ...file, data: toBase64(file.data), lods: file.lods?.map((l) => ({ ...l, data: toBase64(l.data) })) };
    }
    return result ?? { ok: true };
  }
}

function toBase64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
