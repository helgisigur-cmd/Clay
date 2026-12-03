import { useState } from 'preact/hooks';
import type { BridgeStatus } from '../core/bridge';
import { describe, type Clay } from '../core/clay';
import { PRESET_LABELS, isPresetName } from '../core/mesh/paint';

type Act = (fn: () => unknown, success?: string) => void;

const MCP_FILE = 'clay-mcp.mjs';

/** Connect Clay to Claude Desktop or Claude Code on this computer (the MCP server). */
export function ClaudePanel({ status, log, onToggle, onClose }: {
  status: BridgeStatus;
  log: { text: string; error?: string }[];
  onToggle(on: boolean): void;
  onClose(): void;
}) {
  const [copied, setCopied] = useState('');
  const path = `/path/to/${MCP_FILE}`;
  const snippets = {
    code: `claude mcp add clay -- node ${path}`,
    desktop: JSON.stringify({ mcpServers: { clay: { command: 'node', args: [path] } } }, null, 2),
  };
  const copy = async (key: keyof typeof snippets) => {
    try {
      await navigator.clipboard.writeText(snippets[key]);
      setCopied(key);
    } catch {
      setCopied('');
    }
  };
  return (
    <section class="panel side-panel" aria-label="Connect to Claude">
      <header class="panel-head">
        <h2>Connect to Claude</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      <p class="muted">
        Let Claude Desktop or Claude Code work in this Clay: build a starting model from a sentence, look at it, paint, rig, and save the
        .glb into your Godot project. You finish it by hand. Everything stays on your computer.
      </p>
      <label class={`connect-toggle ${status}`}>
        <input type="checkbox" checked={status !== 'off'} onChange={(e) => onToggle((e.target as HTMLInputElement).checked)} />
        <span class="dot" />
        <span>{status === 'off' ? 'Off' : status === 'looking' ? 'Looking for Claude on this computer…' : 'Connected: Claude can use Clay'}</span>
      </label>
      <ol class="tips">
        <li>
          <strong>Get the connector:</strong> <a href={`./${MCP_FILE}`} download={MCP_FILE}>download {MCP_FILE}</a> (one file; needs{' '}
          <a href="https://nodejs.org" target="_blank" rel="noreferrer">Node.js</a> 18 or newer).
        </li>
        <li>
          <strong>Claude Code:</strong> run
          <pre class="snippet">{snippets.code}</pre>
          <button onClick={() => copy('code')}>{copied === 'code' ? 'Copied' : 'Copy'}</button>
        </li>
        <li>
          <strong>Claude Desktop:</strong> Settings → Developer → Edit Config, add
          <pre class="snippet">{snippets.desktop}</pre>
          <button onClick={() => copy('desktop')}>{copied === 'desktop' ? 'Copied' : 'Copy'}</button> then restart Claude Desktop.
        </li>
        <li><strong>Turn on the switch above</strong> in Clay, in Chrome, Edge or Firefox on the same computer. Chrome may ask to let Clay reach apps on this device: allow it.</li>
        <li>Ask Claude, for example: <em>"Make an old waterlogged crate of earth in Clay and save it to my Godot project's assets folder."</em></li>
      </ol>
      <p class="muted small">
        Not on a tablet or phone: the connector runs on a computer and Clay must be open on that same computer. Safari may block the
        connection; use Chrome there.
      </p>
      {log.length > 0 && (
        <ul class="script-log" aria-label="What Claude did">
          {log.map((l, i) => (
            <li key={i} class={l.error ? 'error' : ''}>
              <code>{l.text}</code>
              {l.error && <span class="detail">{l.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "Make from words": a starting model from one line, at the top of the shape picker. */
export function MakeBox({ clay, act, onDone }: { clay: Clay; act: Act; onDone(): void }) {
  const [text, setText] = useState('');
  const examples = ['old waterlogged crate of earth', 'sailor', 'vampire', 'rough rock', 'rusty barrel', 'dog'];
  const make = (t: string) => {
    if (!t.trim()) return;
    act(() => {
      clay.run('make', { text: t });
      onDone();
    }, 'Made a starting model. Finish it by hand; undo goes back step by step.');
  };
  return (
    <div class="make-box">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          make(text);
        }}
      >
        <input
          type="text"
          value={text}
          placeholder="Or describe it: an old waterlogged crate…"
          aria-label="Describe what to make"
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
        />
        <button class="primary-btn" type="submit" disabled={!text.trim()}>Make</button>
      </form>
      <div class="make-examples">
        {examples.map((x) => <button key={x} type="button" onClick={() => make(x)}>{x}</button>)}
      </div>
    </div>
  );
}

/** Named parts: paint one with the current material, forget it, or name a new one by tapping the model. */
export function PartsPanel({ clay, act, paint, onNamePart, naming, onClose }: {
  clay: Clay;
  act: Act;
  paint: string;
  naming: string | null;
  onNamePart(name: string | null): void;
  onClose(): void;
}) {
  const [name, setName] = useState('');
  const info = describe(clay);
  const list = clay.run('region.list') as { body_parts: string[] };
  const paintName = isPresetName(paint) ? PRESET_LABELS[paint] : paint;
  const target = isPresetName(paint) ? { preset: paint } : { color: paint };
  return (
    <section class="panel side-panel" aria-label="Parts">
      <header class="panel-head">
        <h2>Parts</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      <p class="muted">Give parts a name ("lid", "face") to paint or shape them in one go, or so Claude can talk about them.</p>
      <form
        class="part-new"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onNamePart(name.trim());
        }}
      >
        <input type="text" value={name} placeholder="New part name" aria-label="New part name" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <button type="submit" class={naming ? 'on' : ''} disabled={!name.trim()}>{naming ? 'Tap the model…' : 'Tap to name'}</button>
      </form>
      {naming && <p class="muted small">Tap a part of the model: everything up to its sharp edges becomes "{naming}". <button onClick={() => onNamePart(null)}>Cancel</button></p>}
      <ul class="parts-list">
        {info.parts.map((p) => (
          <li key={p.name}>
            <div>
              <strong>{p.name.replace(/_/g, ' ')}</strong>
              <span class="muted small"> {Math.round(p.share * 100)}% · {p.materials.map((m) => PRESET_LABELS[m]).join(', ')}</span>
            </div>
            <div class="part-actions">
              <button onClick={() => act(() => clay.run('paint.region', { region: p.name, ...target }), `${p.name.replace(/_/g, ' ')} painted ${paintName}.`)}>Paint</button>
              <button onClick={() => act(() => clay.run('region.delete', { name: p.name }))} title="Forget the name (the model does not change)">Forget</button>
            </div>
          </li>
        ))}
        {list.body_parts.map((b) => (
          <li key={b} class="body-part">
            <div>
              <strong>{b}</strong>
              <span class="muted small"> from the bones</span>
            </div>
            <div class="part-actions">
              <button onClick={() => act(() => clay.run('paint.region', { region: b, ...target }), `${b} painted ${paintName}.`)}>Paint</button>
            </div>
          </li>
        ))}
        {!info.parts.length && !list.body_parts.length && <li class="muted small">No parts yet.</li>}
      </ul>
    </section>
  );
}

/** One line for a mood ("waterlogged and rotten"), at the top of the Wear panel. */
export function MoodRow({ clay, act }: { clay: Clay; act: Act }) {
  const [text, setText] = useState('');
  return (
    <form
      class="mood-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) act(() => clay.run('paint.mood', { text }), 'Mood applied. Undo takes it back step by step.');
      }}
    >
      <label>
        <strong>Mood</strong>
        <span class="muted"> Describe it: waterlogged, rotten, old, muddy, rusty, scuffed, broken.</span>
      </label>
      <div class="mood-input">
        <input type="text" value={text} placeholder="waterlogged and rotten" aria-label="Mood" onInput={(e) => setText((e.target as HTMLInputElement).value)} />
        <button class="primary-btn" type="submit" disabled={!text.trim() || !clay.model.mesh}>Apply</button>
      </div>
    </form>
  );
}
