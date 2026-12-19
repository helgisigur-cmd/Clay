#!/usr/bin/env node
// Clay MCP server: lets Claude Desktop or Claude Code work in Clay while Clay
// is open in a browser on the same computer.
//
//   Claude Code:     claude mcp add clay -- node /path/to/clay-mcp.mjs
//   Claude Desktop:  add to claude_desktop_config.json:
//                    { "mcpServers": { "clay": { "command": "node", "args": ["/path/to/clay-mcp.mjs"] } } }
//
// Then open Clay in Chrome, Edge or Firefox on this computer and turn on
// File → Connect to Claude. Claude's requests go: Claude → this server (stdio)
// → Clay in the browser (a local web address only this computer can reach)
// → back. Nothing leaves your computer. No packages to install: Node 18+ only.
//
// Options (environment variables): CLAY_PORT (default 41847),
// CLAY_EXPORT_DIR (where .glb files are written; default: the folder Claude
// starts this server in).

import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createInterface } from 'node:readline';

const PORT = Number(process.env.CLAY_PORT || 41847);
const EXPORT_DIR = resolve(process.env.CLAY_EXPORT_DIR || process.cwd());
const VERSION = '0.6.0';
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const log = (...a) => process.stderr.write(`[clay-mcp] ${a.join(' ')}\n`);

// ---- the browser side: Clay long-polls for jobs and posts results back ----------

/** Jobs waiting for the browser, and jobs the browser is working on. */
const queue = [];
const pending = new Map();
/** A browser waiting for the next job (long poll). */
let waiter = null;
let lastSeen = 0;
let nextId = 1;

const browserConnected = () => Date.now() - lastSeen < 40_000;

function cors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  // Lets an https page (Clay on the web) reach this local address in Chrome.
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Access-Control-Max-Age', '600');
}

function sendJob(res, job) {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(job));
}

function dispatch() {
  if (waiter && queue.length) {
    const { res, timer } = waiter;
    waiter = null;
    clearTimeout(timer);
    sendJob(res, queue.shift());
  }
}

const http = createServer((req, res) => {
  cors(req, res);
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === 'GET' && url.pathname === '/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ clay_mcp: VERSION, browser: browserConnected() }));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/next') {
    lastSeen = Date.now();
    if (waiter) {
      // Only one Clay window at a time: the newest one takes over.
      clearTimeout(waiter.timer);
      waiter.res.writeHead(409, { 'content-type': 'application/json' });
      waiter.res.end(JSON.stringify({ error: 'Another Clay window connected.' }));
    }
    const timer = setTimeout(() => {
      if (waiter?.res === res) waiter = null;
      res.writeHead(204);
      res.end();
    }, 25_000);
    waiter = { res, timer };
    req.on('close', () => {
      if (waiter?.res === res) {
        clearTimeout(timer);
        waiter = null;
      }
    });
    dispatch();
    return;
  }
  if (req.method === 'POST' && url.pathname === '/result') {
    lastSeen = Date.now();
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => {
      body += c;
      if (body.length > 64 * 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      try {
        const msg = JSON.parse(body);
        const job = pending.get(msg.id);
        if (job) {
          pending.delete(msg.id);
          clearTimeout(job.timer);
          if (msg.ok) job.resolve(msg.result);
          else job.reject(new Error(msg.error || 'Clay could not do that.'));
        }
        res.writeHead(204);
        res.end();
      } catch {
        res.writeHead(400);
        res.end();
      }
    });
    return;
  }
  res.writeHead(404);
  res.end();
});

http.on('error', (err) => {
  log(err.code === 'EADDRINUSE' ? `port ${PORT} is busy: another Clay MCP server is running? Set CLAY_PORT to use another.` : String(err));
});
http.listen(PORT, '127.0.0.1', () => log(`waiting for Clay on http://127.0.0.1:${PORT}`));

/** Ask the browser to do something; waits for Clay to connect (briefly) and answer. */
async function ask(tool, args) {
  if (!browserConnected()) {
    for (let i = 0; i < 20 && !browserConnected(); i++) await new Promise((r) => setTimeout(r, 500));
    if (!browserConnected()) {
      throw new Error(
        `Clay is not connected. Open Clay in Chrome, Edge or Firefox on this computer and turn on File → Connect to Claude ` +
        `(it looks for this server at http://127.0.0.1:${PORT}).`,
      );
    }
  }
  const id = nextId++;
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      const i = queue.findIndex((j) => j.id === id);
      if (i >= 0) queue.splice(i, 1);
      reject(new Error('Clay did not answer within 2 minutes. Is its tab still open?'));
    }, 120_000);
    pending.set(id, { resolve: resolvePromise, reject, timer });
    queue.push({ id, tool, args });
    dispatch();
  });
}

// ---- the Claude side: MCP over stdio -------------------------------------------

const TOOLS = [
  {
    name: 'clay_command',
    description:
      'Run one Clay command, exactly as the buttons do. Units are metres; Y is up; the model stands on y = 0, ' +
      'centred on x = 0, front facing +Z; the character\'s left is +X. Examples: command "make" args {"text": "an old waterlogged crate of earth"}; ' +
      'command "sculpt" args {"tool": "carve", "path": [[0.1, 0.3, 0.25], [0.2, 0.3, 0.25]], "radius": 0.01}; ' +
      'command "paint.preset" args {"region": "lid", "preset": "wet_wood"}; command "bones.template" args {"template": "human"}. ' +
      'Small detail (faces, fingers, hair): command "detail.local" args {"area": {"at": [0, 1.6, 0.1], "radius": 0.1}} adds detail in one area, ' +
      'then "sculpt" with tool "crease", "ridge", "puff" or "strands" and the same "area" keeps strokes inside it. ' +
      'Body parts: "part.add" {"part": "head", "style": "realistic"}, {"part": "hand", "style": "relaxed", "side": "both"}, {"part": "foot", "style": "boot"}, {"part": "torso", "style": "feminine"}, {"part": "arm", "style": "strong"} or {"part": "leg", "style": "lean"} puts a ready-made part on a figure (arms and legs before hands and feet); "part.fuse" then melts the joins into one smooth surface; "part.save" {"part": "head", "name": "Grumpy head"} (hands, feet, arms, legs: "side": "left" or "right") saves a part to the person\'s library and "part.add" {"saved": "Grumpy head"} puts it on another figure (sized and fitted; "part.library" lists them, "part.forget" removes one); "part.save" {"part": "nose", "name": "Roman nose"} keeps a nose\'s shape, and "part.add" {"saved": "Roman nose"} swaps it for the nose of another head; "part.save" {"part": "ear", "name": "Elf ear"} keeps an ear\'s shape the same way and "part.add" {"saved": "Elf ear"} swaps it for both ears of another head ("side" for one); ' +
      '"screenshot" {"view": "front", "region": "head"} shows it close up. ' +
      'Expressions (blend shapes): "expression.new" {"name": "Smile", "start": "smile"}, then "expression.edit" {"name": "Smile"}, "sculpt" strokes, "expression.done". ' +
      'Eyes that move: "eyes.add" {"iris": "blue"} shapes lids and puts a loose eyeball in each socket (regions left_eye, right_eye; a human skeleton gets LeftEye/RightEye bones); then "expression.new" with "start" "blink", "wink_left", "wink_right", "squint", "wide", "look_left", "look_right", "look_up" or "look_down". ' +
      'Every command can be undone (command "undo"). Use clay_help for the full list.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Command name, e.g. "new", "sculpt", "paint.fill", "region.box", "bones.autoskin".' },
        args: { type: 'object', description: 'Named arguments for the command.', additionalProperties: true },
      },
      required: ['command'],
    },
  },
  {
    name: 'clay_script',
    description:
      'Run a Clay script: one command per line, like sculpt("carve", path=[[0.1, 0.2, 0.15], [0.05, 0.25, 0.17]], radius=0.008). ' +
      'Stops at the first error and reports its line. Lines starting with # are comments.',
    inputSchema: { type: 'object', properties: { script: { type: 'string' } }, required: ['script'] },
  },
  {
    name: 'clay_describe',
    description: 'Describe the model: shape, size and bounds in metres, triangles, materials, named parts, bones and skin.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'clay_screenshot',
    description: 'See the model: a PNG from a view (front, back, left, right, top, three_quarter, or current = as on screen).',
    inputSchema: {
      type: 'object',
      properties: {
        view: { type: 'string', enum: ['front', 'back', 'left', 'right', 'top', 'three_quarter', 'current'] },
        size: { type: 'number', description: 'Pixels, 64-2048 (default 512).' },
      },
    },
  },
  {
    name: 'clay_export',
    description:
      'Export the model as a game-ready .glb for Godot (simplified to the budget, with paint, materials and bones) and save it ' +
      'to a folder on this computer, e.g. the Godot project\'s assets folder.',
    inputSchema: {
      type: 'object',
      properties: {
        budget: { type: 'string', enum: ['prop', 'character', 'hero'], description: 'Triangle budget: prop 3,000, character 10,000, hero 25,000.' },
        bake: { type: 'number', enum: [256, 512, 1024, 2048, 4096], description: 'Bake the paint into a texture this many pixels square (keeps painted detail the simplified mesh would lose).' },
        lods: { type: 'boolean', description: 'Also save two lighter versions (_lod1, _lod2) at a half and a quarter of the triangles.' },
        folder: { type: 'string', description: `Folder to save into (default: ${EXPORT_DIR}).` },
      },
    },
  },
  {
    name: 'clay_help',
    description: 'List every Clay command with how to call it, and the conventions.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const text = (t) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 2) }] });

async function callTool(name, args = {}) {
  switch (name) {
    case 'clay_command': {
      if (typeof args.command !== 'string') throw new Error('"command" must be a command name.');
      return text(await ask('run', { command: args.command, args: args.args ?? {} }));
    }
    case 'clay_script': {
      if (typeof args.script !== 'string') throw new Error('"script" must be text.');
      const r = await ask('script', { script: args.script });
      return { ...text(r), isError: !!r.error };
    }
    case 'clay_describe':
      return text(await ask('run', { command: 'describe', args: {} }));
    case 'clay_help':
      return text(await ask('help', {}));
    case 'clay_screenshot': {
      const r = await ask('run', { command: 'screenshot', args: { view: args.view ?? 'three_quarter', size: args.size ?? 512 } });
      const m = /^data:(image\/\w+);base64,(.*)$/.exec(r.image || '');
      if (!m) throw new Error('Clay sent no picture.');
      return { content: [{ type: 'image', data: m[2], mimeType: m[1] }, { type: 'text', text: `${r.view} view, ${r.width}×${r.height}` }] };
    }
    case 'clay_export': {
      const opts = {};
      if (args.budget) opts.budget = args.budget;
      if (args.bake) opts.bake = args.bake;
      if (args.lods) opts.lods = true;
      const r = await ask('run', { command: 'export', args: opts });
      const folder = resolve(args.folder || EXPORT_DIR);
      await mkdir(folder, { recursive: true });
      const saved = [];
      for (const f of [r, ...(r.lods || [])]) {
        const path = join(folder, f.fileName);
        await writeFile(path, Buffer.from(f.data, 'base64'));
        saved.push({ path, triangles: f.triangles });
      }
      const result = { saved: saved[0].path, triangles: r.triangles, bones: r.bones, notes: r.notes };
      if (saved.length > 1) result.lighter_versions = saved.slice(1);
      return text(result);
    }
    default:
      throw new Error(`Unknown tool "${name}".`);
  }
}

function reply(id, result, error) {
  if (id === undefined || id === null) return;
  const msg = error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result };
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handle(msg) {
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize':
      return reply(id, {
        protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'clay', version: VERSION },
        instructions:
          'Clay is a beginner 3D tool open in the user\'s browser. Work in small steps, take a clay_screenshot to check, ' +
          'and leave finishing touches to the user. Start a model with clay_command make or new; save to Godot with clay_export.',
      });
    case 'ping':
      return reply(id, {});
    case 'tools/list':
      return reply(id, { tools: TOOLS });
    case 'tools/call':
      try {
        return reply(id, await callTool(params?.name, params?.arguments));
      } catch (err) {
        return reply(id, { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true });
      }
    default:
      if (method?.startsWith('notifications/')) return;
      return reply(id, undefined, { code: -32601, message: `Method not found: ${method}` });
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    reply(null, undefined, { code: -32700, message: 'Parse error' });
    return;
  }
  for (const m of Array.isArray(msg) ? msg : [msg]) handle(m).catch((err) => reply(m.id, undefined, { code: -32603, message: String(err) }));
});
rl.on('close', () => process.exit(0));
