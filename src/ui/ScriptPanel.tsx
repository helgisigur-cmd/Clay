import { useRef, useState } from 'preact/hooks';
import type { Clay } from '../core/clay';
import { guideForClaude, runScript } from '../core/script';

interface LogLine {
  line: number;
  text: string;
  ok: boolean;
  detail?: string;
}

const STORAGE_KEY = 'clay.script';
const EXAMPLE = `# Paste a script from Claude here and press Run.
# Each line is one step you can undo.
describe()
`;

function loadDraft(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? EXAMPLE;
  } catch {
    return EXAMPLE;
  }
}

function saveDraft(text: string) {
  try {
    localStorage.setItem(STORAGE_KEY, text);
  } catch {
    /* private mode: the draft just isn't remembered */
  }
}

function summarize(result: unknown): string | undefined {
  if (result === undefined) return undefined;
  if (result === null) return 'nothing there';
  if (typeof result === 'object' && result && 'text' in result && typeof (result as { text: unknown }).text === 'string') {
    return (result as { text: string }).text;
  }
  if (typeof result === 'object' && result && 'data' in result) return 'done';
  const json = JSON.stringify(result);
  return json.length > 300 ? json.slice(0, 300) + '…' : json;
}

/**
 * Run Script: paste a script Claude wrote in chat and watch it play one
 * step at a time. "Copy guide for Claude" gives Claude what it needs to
 * write one: the commands, the conventions and the current model.
 */
export function ScriptPanel({ clay, onClose, onToast }: { clay: Clay; onClose(): void; onToast(text: string, error?: boolean): void }) {
  const [text, setText] = useState(loadDraft);
  const [log, setLog] = useState<LogLine[]>([]);
  const [running, setRunning] = useState(false);
  const [added, setAdded] = useState(0);
  const stop = useRef<AbortController | null>(null);

  const run = async () => {
    setLog([]);
    setAdded(0);
    setRunning(true);
    const controller = new AbortController();
    stop.current = controller;
    try {
      const result = await runScript(clay, text, {
        delayMs: 250,
        signal: controller.signal,
        onStep: (p) =>
          setLog((l) => [...l, { line: p.call.line, text: p.call.text, ok: !p.error, detail: p.error ?? summarize(p.result) }]),
      });
      setAdded(result.stepsAdded);
      if (result.error) onToast('The script stopped at an error. Fix that line and run it again.', true);
      else if (result.stopped) onToast(`Stopped after ${result.ran} command${result.ran === 1 ? '' : 's'}.`);
      else onToast(`Script finished: ${result.ran} command${result.ran === 1 ? '' : 's'}.`);
    } catch (err) {
      // A mistake found before anything ran.
      const message = err instanceof Error ? err.message : String(err);
      setLog([{ line: 0, text: 'Nothing ran', ok: false, detail: message }]);
    } finally {
      setRunning(false);
      stop.current = null;
    }
  };

  const undoScript = () => {
    if (added > 0) {
      clay.run('undo', { count: added });
      onToast(`Took back the script's ${added} step${added === 1 ? '' : 's'}.`);
      setAdded(0);
    }
  };

  const copy = async (what: string, label: string) => {
    try {
      await navigator.clipboard.writeText(what);
      onToast(`${label} copied. Paste it into your chat with Claude.`);
    } catch {
      onToast('Could not copy here. Select the text and copy it by hand.', true);
    }
  };

  const output = log.map((l) => `${l.ok ? 'ok' : 'error'} ${l.line ? `line ${l.line}: ` : ''}${l.text}${l.detail ? `\n   ${l.detail}` : ''}`).join('\n');

  return (
    <section class="panel script-panel" aria-label="Run script">
      <header class="panel-head">
        <h2>Run script</h2>
        <button class="close" onClick={onClose} aria-label="Close">Close</button>
      </header>
      <textarea
        class="script-text"
        value={text}
        spellcheck={false}
        autocapitalize="off"
        autocomplete="off"
        autocorrect="off"
        onInput={(e) => {
          const v = (e.target as HTMLTextAreaElement).value;
          setText(v);
          saveDraft(v);
        }}
      />
      <div class="panel-actions">
        {running ? (
          <button class="primary-btn" onClick={() => stop.current?.abort()}>Stop</button>
        ) : (
          <button class="primary-btn" onClick={run} disabled={!text.trim()}>Run</button>
        )}
        <button onClick={undoScript} disabled={running || added === 0}>Undo script</button>
        <button onClick={() => copy(guideForClaude(clay), 'Guide for Claude')}>Copy guide for Claude</button>
        {log.length > 0 && <button onClick={() => copy(output, 'Output')}>Copy output</button>}
      </div>
      {log.length > 0 && (
        <ol class="script-log">
          {log.map((l, i) => (
            <li key={i} class={l.ok ? 'ok' : 'error'}>
              <code>{l.line ? `${l.line}  ` : ''}{l.text}</code>
              {l.detail && <div class="detail">{l.detail}</div>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
