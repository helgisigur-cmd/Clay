import { COMMANDS, CommandError, type Clay } from './clay';
import { isRecord } from './project';

/**
 * Clay scripts: one command per line, in the same style Claude writes them.
 *
 *   # a comment
 *   new("sphere", size=[0.4, 0.3, 0.35])
 *   sculpt("carve", path=[[0.1, 0.2, 0.15], [0.05, 0.25, 0.17]], radius=0.008, strength=0.7)
 *   describe()
 *
 * Values are numbers, "strings", [lists], {objects}, true/false (True/False)
 * and null (None). A call may span several lines.
 */

export interface ScriptCall {
  line: number;
  name: string;
  positional: unknown[];
  named: Record<string, unknown>;
  text: string;
}

export class ScriptError extends Error {
  constructor(message: string, readonly line: number) {
    super(`Line ${line}: ${message}`);
  }
}

type Tok =
  | { t: 'name'; v: string; line: number; pos: number }
  | { t: 'num'; v: number; line: number; pos: number }
  | { t: 'str'; v: string; line: number; pos: number }
  | { t: 'punct'; v: string; line: number; pos: number }
  | { t: 'nl'; line: number; pos: number };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') {
      out.push({ t: 'nl', line, pos: i });
      line++;
      i++;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      i++;
    } else if (c === '#' || (c === '/' && src[i + 1] === '/')) {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === ';') {
      out.push({ t: 'nl', line, pos: i });
      i++;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(src.slice(i))!;
      out.push({ t: 'name', v: m[0], line, pos: i });
      i += m[0].length;
    } else if (/[-+0-9.]/.test(c)) {
      const m = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(src.slice(i));
      if (!m) throw new ScriptError(`I can't read "${src.slice(i, i + 12).split('\n')[0]}".`, line);
      out.push({ t: 'num', v: Number(m[0]), line, pos: i });
      i += m[0].length;
    } else if (c === '"' || c === "'" || c === '“' || c === '”' || c === '‘' || c === '’') {
      // Typographic quotes appear when a script is pasted from a chat or notes app.
      const close = c === '“' ? '”' : c === '‘' ? '’' : c;
      const ends = close === '”' ? ['”', '“'] : close === '’' ? ['’', '‘'] : [close];
      let j = i + 1;
      let s = '';
      while (j < src.length && !ends.includes(src[j])) {
        if (src[j] === '\n') throw new ScriptError('A text value is missing its closing quote.', line);
        if (src[j] === '\\' && j + 1 < src.length) {
          const e = src[j + 1];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          j += 2;
        } else s += src[j++];
      }
      if (j >= src.length) throw new ScriptError('A text value is missing its closing quote.', line);
      out.push({ t: 'str', v: s, line, pos: i });
      i = j + 1;
    } else if ('()[]{},=:'.includes(c)) {
      out.push({ t: 'punct', v: c, line, pos: i });
      i++;
    } else {
      throw new ScriptError(`Unexpected character "${c}".`, line);
    }
  }
  return out;
}

export function parseScript(src: string): ScriptCall[] {
  const toks = tokenize(src);
  let k = 0;
  const peek = () => toks[k];
  const skipNewlines = () => {
    while (toks[k]?.t === 'nl') k++;
  };
  const expect = (v: string): Tok => {
    skipNewlines();
    const tok = toks[k];
    if (!tok || tok.t !== 'punct' || tok.v !== v) {
      throw new ScriptError(`Expected "${v}"${tok ? ` but found ${describeTok(tok)}` : ' before the end'}.`, tok?.line ?? lastLine());
    }
    k++;
    return tok;
  };
  const lastLine = () => toks[toks.length - 1]?.line ?? 1;

  const value = (): unknown => {
    skipNewlines();
    const tok = toks[k];
    if (!tok) throw new ScriptError('A value is missing at the end of the script.', lastLine());
    if (tok.t === 'num' || tok.t === 'str') {
      k++;
      return tok.v;
    }
    if (tok.t === 'name') {
      k++;
      const words: Record<string, unknown> = { true: true, True: true, false: false, False: false, null: null, None: null };
      if (tok.v in words) return words[tok.v];
      throw new ScriptError(`"${tok.v}" is not a value. Put text in quotes: "${tok.v}".`, tok.line);
    }
    if (tok.t === 'punct' && tok.v === '[') {
      k++;
      const items: unknown[] = [];
      skipNewlines();
      while (!(peek()?.t === 'punct' && (peek() as { v: string }).v === ']')) {
        items.push(value());
        skipNewlines();
        if (peek()?.t === 'punct' && (peek() as { v: string }).v === ',') k++;
        else break;
        skipNewlines();
      }
      expect(']');
      return items;
    }
    if (tok.t === 'punct' && tok.v === '{') {
      k++;
      const obj: Record<string, unknown> = {};
      skipNewlines();
      while (!(peek()?.t === 'punct' && (peek() as { v: string }).v === '}')) {
        const key = toks[k];
        if (!key || (key.t !== 'str' && key.t !== 'name')) throw new ScriptError('Expected a key in { }.', key?.line ?? lastLine());
        k++;
        expect(':');
        obj[key.v as string] = value();
        skipNewlines();
        if (peek()?.t === 'punct' && (peek() as { v: string }).v === ',') k++;
        else break;
        skipNewlines();
      }
      expect('}');
      return obj;
    }
    throw new ScriptError(`Expected a value but found ${describeTok(tok)}.`, tok.line);
  };

  const calls: ScriptCall[] = [];
  for (;;) {
    skipNewlines();
    const tok = toks[k];
    if (!tok) break;
    if (tok.t !== 'name') throw new ScriptError(`Expected a command name but found ${describeTok(tok)}.`, tok.line);
    k++;
    const open = expect('(');
    const positional: unknown[] = [];
    const named: Record<string, unknown> = {};
    skipNewlines();
    while (!(peek()?.t === 'punct' && (peek() as { v: string }).v === ')')) {
      const a = toks[k];
      const b = toks[k + 1];
      if (a?.t === 'name' && b?.t === 'punct' && b.v === '=') {
        k += 2;
        if (a.v in named) throw new ScriptError(`"${a.v}" is given twice.`, a.line);
        named[a.v] = value();
      } else {
        if (Object.keys(named).length) {
          throw new ScriptError('Plain values must come before name=value ones.', a?.line ?? open.line);
        }
        positional.push(value());
      }
      skipNewlines();
      if (peek()?.t === 'punct' && (peek() as { v: string }).v === ',') k++;
      else break;
      skipNewlines();
    }
    const close = expect(')');
    const end = toks[k];
    if (end && end.t !== 'nl') throw new ScriptError('Put each command on its own line.', end.line);
    calls.push({ line: tok.line, name: tok.v, positional, named, text: src.slice(tok.pos, close.pos + 1) });
  }
  return calls;
}

function describeTok(tok: Tok): string {
  if (tok.t === 'nl') return 'the end of the line';
  if (tok.t === 'str') return `"${tok.v}"`;
  return `"${String(tok.v)}"`;
}

/** Turn a parsed call into a command's named arguments. */
export function callArgs(call: ScriptCall): Record<string, unknown> {
  const def = COMMANDS.get(call.name);
  if (!def) {
    throw new ScriptError(`There is no command called "${call.name}". Commands: ${[...COMMANDS.keys()].join(', ')}.`, call.line);
  }
  // f({...}) with a single object is the same as f(key=value, ...).
  if (call.positional.length === 1 && isRecord(call.positional[0]) && Object.keys(call.named).length === 0 && def.params[0] !== 'text') {
    return { ...call.positional[0] };
  }
  if (call.positional.length > def.params.length) {
    throw new ScriptError(
      `${call.name}() takes at most ${def.params.length} plain value${def.params.length === 1 ? '' : 's'}${def.params.length ? ` (${def.params.join(', ')})` : ''}.`,
      call.line,
    );
  }
  const args: Record<string, unknown> = {};
  call.positional.forEach((v, i) => { args[def.params[i]] = v; });
  for (const [key, v] of Object.entries(call.named)) {
    if (key in args) throw new ScriptError(`"${key}" is given twice.`, call.line);
    args[key] = v;
  }
  return args;
}

export interface ScriptProgress {
  index: number;
  call: ScriptCall;
  result?: unknown;
  error?: string;
}

export interface RunOptions {
  /** Pause between commands so you can watch it play. */
  delayMs?: number;
  signal?: AbortSignal;
  onStep?(p: ScriptProgress): void;
}

export interface RunResult {
  ran: number;
  /** Model steps the script added (undo this many to take the script back). */
  stepsAdded: number;
  error?: string;
  stopped?: boolean;
}

/** Check the whole script first, then run it one command at a time. Stops at the first error. */
export async function runScript(clay: Clay, src: string, options: RunOptions = {}): Promise<RunResult> {
  const calls = parseScript(src);
  const argsList = calls.map(callArgs);
  const startSteps = clay.project.steps.length;
  let ran = 0;
  for (let i = 0; i < calls.length; i++) {
    if (options.signal?.aborted) return { ran, stepsAdded: clay.project.steps.length - startSteps, stopped: true };
    const call = calls[i];
    try {
      let result = clay.run(call.name, argsList[i]);
      if (result instanceof Promise) result = await result;
      ran++;
      options.onStep?.({ index: i, call, result });
    } catch (err) {
      const message = err instanceof CommandError || err instanceof Error ? err.message : String(err);
      const error = `Line ${call.line}: ${message}`;
      options.onStep?.({ index: i, call, error });
      return { ran, stepsAdded: clay.project.steps.length - startSteps, error };
    }
    if (options.delayMs && i < calls.length - 1) await new Promise((r) => setTimeout(r, options.delayMs));
  }
  return { ran, stepsAdded: clay.project.steps.length - startSteps };
}

/** A short guide to paste into a chat with Claude, with the current model's description. */
export function guideForClaude(clay: Clay): string {
  const cmds = [...COMMANDS.values()].filter((c) => !['save', 'open', 'export', 'help'].includes(c.name));
  const d = clay.run('describe') as { text: string };
  return [
    'Clay script guide (paste a script back into Clay > Script > Run).',
    '',
    'Conventions: units are metres. Y is up; the model stands on y = 0, centred on x = 0, and its front faces +Z.',
    'One command per line, like: sculpt("carve", path=[[0.1, 0.2, 0.15], [0.05, 0.25, 0.17]], radius=0.008, strength=0.7)',
    'Paths are lists of [x, y, z] points on or near the surface; Clay snaps them onto it and brushes evenly along them.',
    'Use probe() to find the surface before carving if you are unsure where it is. Every command can be undone.',
    'Paint: colours are "#rrggbb"; presets set colour and shine together. Paint the base first (paint.preset("all", ...) or paint.fill), then paint.wear effects last.',
    'Parts: name them with region.part / region.box / region.sphere, then paint.preset("lid", "wet_wood") or sculpt.region("lid", "flatten"). A skinned figure also has body parts: head, hands, torso, arms, legs, feet.',
    'Quick starts: make("an old waterlogged crate of earth") builds a starting model; paint.mood("waterlogged and rotten") adds wear.',
    'Bones: bones.template("human") then bones.fit() and bones.autoskin(); check with bones.list() and bones.weights(at=...). Left bones are on +X (the character\'s left). Joints moved after auto-skin need bones.autoskin() again.',
    '',
    'Commands:',
    ...cmds.map((c) => `- ${c.usage}\n  ${c.summary}`),
    '',
    `Current model: ${d.text}`,
  ].join('\n');
}
