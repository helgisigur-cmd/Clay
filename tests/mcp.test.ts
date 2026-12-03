import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Bridge } from '../src/core/bridge';
import { Clay } from '../src/core/clay';

/** End to end: a stand-in for Claude speaks MCP to the server; Clay (the command layer) answers through the bridge. */
describe('Clay MCP server', () => {
  const port = 41900 + Math.floor(Math.random() * 500);
  const dir = mkdtempSync(join(tmpdir(), 'clay-mcp-'));
  let server: ChildProcessWithoutNullStreams;
  const waiting = new Map<number, (msg: any) => void>();
  let nextId = 1;
  const clay = new Clay();
  clay.view = { screenshot: async (view, size) => `data:image/png;base64,${Buffer.from(`${view}:${size}`).toString('base64')}` };
  const bridge = new Bridge(clay, `http://127.0.0.1:${port}`);

  const rpc = (method: string, params?: unknown) =>
    new Promise<any>((resolve) => {
      const id = nextId++;
      waiting.set(id, resolve);
      server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  const call = (name: string, args: Record<string, unknown> = {}) => rpc('tools/call', { name, arguments: args }).then((m) => m.result);

  beforeAll(async () => {
    server = spawn(process.execPath, ['public/clay-mcp.mjs'], { env: { ...process.env, CLAY_PORT: String(port), CLAY_EXPORT_DIR: dir } });
    createInterface({ input: server.stdout }).on('line', (line) => {
      const msg = JSON.parse(line);
      waiting.get(msg.id)?.(msg);
    });
    await new Promise<void>((resolve) => server.stderr.on('data', (d) => String(d).includes('waiting for Clay') && resolve()));
    bridge.start();
  });

  afterAll(() => {
    bridge.stop();
    server.kill();
  });

  it('introduces itself and lists its tools', async () => {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(init.result.serverInfo.name).toBe('clay');
    expect(init.result.protocolVersion).toBe('2025-06-18');
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const list = await rpc('tools/list');
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(
      ['clay_command', 'clay_script', 'clay_describe', 'clay_screenshot', 'clay_export', 'clay_help'],
    );
  });

  it('Claude builds a crate from one line, looks at it, and saves the .glb into a folder', async () => {
    const made = await call('clay_command', { command: 'make', args: { text: 'an old waterlogged crate of earth' } });
    expect(made.isError).toBeUndefined();
    expect(made.content[0].text).toMatch(/paint\.swap/);
    expect(clay.model.shape).toBe('crate');

    const desc = await call('clay_describe');
    expect(desc.content[0].text).toMatch(/Parts: lid/);

    const shot = await call('clay_screenshot', { view: 'front', size: 256 });
    expect(shot.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(Buffer.from(shot.content[0].data, 'base64').toString()).toBe('front:256');

    const saved = await call('clay_export', { budget: 'prop', folder: join(dir, 'godot', 'assets') });
    const info = JSON.parse(saved.content[0].text);
    expect(info.saved).toMatch(/old_waterlogged_crate_of_earth\.glb$/);
    expect(readFileSync(info.saved).subarray(0, 4).toString()).toBe('glTF');
    expect(info.bones).toBe(2);
  });

  it('runs scripts and reports errors plainly; the person can finish by hand', async () => {
    const ok = await call('clay_script', { script: 'paint.preset("lid", "rusty_iron")\npaint.wear("worn_edges", 0.5, region="lid")' });
    expect(ok.isError).toBe(false);
    const bad = await call('clay_script', { script: 'paint.preset("lid", "rusty_iron")\nsculpt("melt", path=[[0,0,0]])' });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toMatch(/Line 2/);
    const unknown = await call('clay_command', { command: 'explode' });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toMatch(/Unknown command "explode"/);
    // By hand: a stroke from the interface lands in the same history.
    const steps = clay.project.steps.length;
    clay.beginStroke('carve', 0.02, 0.5);
    clay.strokePoint([0, 0.25, 0.25]);
    clay.endStroke();
    expect(clay.project.steps.length).toBe(steps + 1);
    const help = await call('clay_help');
    expect(help.content[0].text).toMatch(/region\.box/);
  });
});
