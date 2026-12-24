import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, lineNumbers } from '@codemirror/view';
import { oneDark } from '@codemirror/theme-one-dark';
import { difference } from '../collab/codemirror';
import { History } from '../collab/history';
import { api } from '../lib/api';
import { languageOf } from '../lib/languages';
import styles from './HistoryPanel.module.css';

const markAdded = StateEffect.define();
const added = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects)
      if (effect.is(markAdded))
        return Decoration.set(effect.value.map(([from, to]) => Decoration.mark({ class: 'cm-just-added' }).range(from, to)));
    return tr.docChanged ? Decoration.none : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export default function HistoryPanel({ roomId, language, canRestore, onRestore, onClose }) {
  const [history, setHistory] = useState(null);
  const [problem, setProblem] = useState('');
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const host = useRef(null);
  const view = useRef(null);

  useEffect(() => {
    api.rooms.history(roomId)
      .then((data) => {
        const loaded = new History(data);
        setHistory(loaded);
        setStep(loaded.length);
      })
      .catch((err) => setProblem(err.message));
  }, [roomId]);

  useEffect(() => {
    view.current = new EditorView({
      parent: host.current,
      state: EditorState.create({
        extensions: [lineNumbers(), oneDark, languageOf(language), added, EditorState.readOnly.of(true), EditorState.lineSeparator.of('\n'), EditorView.lineWrapping],
      }),
    });
    return () => view.current.destroy();
  }, [language]);

  const version = useMemo(() => history?.at(step), [history, step]);
  useEffect(() => {
    if (!version || !view.current) return;
    const before = view.current.state.doc.toString();
    view.current.dispatch({ changes: difference(before, version.text), effects: markAdded.of(version.added) });
    if (version.added[0]) view.current.dispatch({ effects: EditorView.scrollIntoView(version.added[0][0], { y: 'nearest' }) });
  }, [version]);

  useEffect(() => {
    if (!playing || !history) return undefined;
    // The whole story takes about ten seconds, however long it is.
    const stride = Math.max(1, Math.round(history.length / 200));
    const timer = setInterval(() => setStep((s) => Math.min(history.length, s + stride)), 50);
    return () => clearInterval(timer);
  }, [playing, history]);
  useEffect(() => {
    if (history && step >= history.length) setPlaying(false);
  }, [step, history]);

  function play() {
    if (!playing && step >= history.length) setStep(0);
    setPlaying(!playing);
  }

  const entry = version?.entry;
  return (
    <section className={styles.panel} aria-label="Version history">
      <header className={styles.header}>
        <h2 className={styles.title}>History</h2>
        <p className={styles.who}>
          {problem || (!history ? 'Loading' : entry
            ? <><b>{entry.username ?? 'Deleted user'}</b> on {new Date(entry.at).toLocaleString()}</>
            : 'The start of this history')}
        </p>
        <button className={styles.close} onClick={onClose}>Close</button>
      </header>
      <div className={styles.text} ref={host} />
      <footer className={styles.controls}>
        <button onClick={play} disabled={!history?.length} className={styles.play}>{playing ? 'Pause' : 'Play'}</button>
        <input
          type="range" min="0" max={history?.length ?? 0} value={step} disabled={!history?.length}
          aria-label="Version" onChange={(e) => { setPlaying(false); setStep(Number(e.target.value)); }}
        />
        <span className={styles.count}>{step} of {history?.length ?? 0}</span>
        {canRestore && (
          <button className={styles.restore} disabled={!history || step === history.length} onClick={() => onRestore(version.text)}>
            Restore this version
          </button>
        )}
      </footer>
    </section>
  );
}
