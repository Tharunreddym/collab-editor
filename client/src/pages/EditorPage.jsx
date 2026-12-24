import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { oneDark } from '@codemirror/theme-one-dark';
import { basicSetup } from 'codemirror';
import { collaboration, difference } from '../collab/codemirror';
import GhostCompanion from '../components/GhostCompanion';
import HistoryPanel from '../components/HistoryPanel';
import InviteModal from '../components/InviteModal';
import PresenceBar from '../components/PresenceBar';
import StatusBar from '../components/StatusBar';
import { useRoomConnection } from '../hooks/useRoomConnection';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { languageOf } from '../lib/languages';
import { runJavaScript } from '../lib/run';
import styles from './Editor.module.css';

export default function EditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [room, setRoom] = useState(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    api.rooms.get(id).then(({ room }) => setRoom(room)).catch((err) => setProblem(err.message));
  }, [id]);

  if (problem) return <Blocked message={problem} onBack={() => navigate('/')} />;
  if (!room) return (
    <div className={styles.loading} role="status" aria-label="Loading">
      <div className={styles.loadingDot} /><div className={styles.loadingDot} /><div className={styles.loadingDot} />
    </div>
  );
  return <Room key={room.id} room={room} onBack={() => navigate('/')} />;
}

function Blocked({ message, onBack }) {
  return (
    <div className={styles.blocked}>
      <p>{message}</p>
      <button className={styles.backBtn} onClick={onBack}>Back to your rooms</button>
    </div>
  );
}

function Room({ room, onBack }) {
  const { token, user } = useAuth();
  const host = useRef(null);
  const view = useRef(null);
  const readOnly = useRef(new Compartment());
  const getView = useCallback(() => view.current, []);
  const connection = useRoomConnection({ roomId: room.id, token, getView });
  const { status, role, unsaved, members, revision, notice, onEdit, onMove, save, dismiss } = connection;
  const canEdit = role === 'owner' || role === 'editor';

  const [showInvite, setShowInvite] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [ghost, setGhost] = useState({});
  const [isTyping, setIsTyping] = useState(false);
  const typingTimer = useRef(null);

  const typed = useCallback((op) => {
    onEdit(op);
    setIsTyping(true);
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => setIsTyping(false), 1500);
  }, [onEdit]);

  // The connection effect above runs after this one has created the view, because layout comes first.
  const attach = useCallback((element) => {
    host.current = element;
    if (!element) {
      view.current?.destroy();
      view.current = null;
      return;
    }
    view.current = new EditorView({
      parent: element,
      state: EditorState.create({
        extensions: [
          basicSetup,
          keymap.of([indentWithTab]),
          EditorState.tabSize.of(2),
          oneDark,
          languageOf(room.language),
          readOnly.current.of(EditorState.readOnly.of(true)),
          EditorView.contentAttributes.of({ 'aria-label': `Code in ${room.name}` }),
          collaboration({ onEdit: typed, onMove }),
        ],
      }),
    });
  }, [room.language, room.name, typed, onMove]);

  useEffect(() => {
    view.current?.dispatch({ effects: readOnly.current.reconfigure(EditorState.readOnly.of(!canEdit)) });
  }, [canEdit]);

  const handleSave = useCallback(() => {
    save();
    setGhost({ saved: Date.now() });
  }, [save]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleSave]);

  async function handleRun() {
    setRunning(true);
    const outcome = await runJavaScript(view.current.state.doc.toString());
    setRunning(false);
    setResult(outcome);
    setGhost(outcome.ok ? { success: true } : { error: true });
    setTimeout(() => setGhost({}), 100);
  }

  function restore(text) {
    // An ordinary edit, so everyone gets it and undo brings the newer text back.
    view.current.dispatch({ changes: difference(view.current.state.doc.toString(), text) });
    setShowHistory(false);
  }

  if (status === 'closed') return <Blocked message={connection.problem} onBack={onBack} />;

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <button className={styles.backBtn} onClick={onBack}>Back</button>
        <div className={styles.divider} />
        <div className={styles.roomInfo}>
          <h1 className={styles.roomName}>{room.name}</h1>
          <span className={styles.langBadge}>{room.language}</span>
        </div>
        <div className={styles.topbarRight}>
          <PresenceBar members={members} currentUserId={user?.id} />
          {room.language === 'javascript' && (
            <button className={styles.runBtn} onClick={handleRun} disabled={running}>{running ? 'Running' : 'Run'}</button>
          )}
          <button className={styles.historyBtn} aria-pressed={showHistory} onClick={() => setShowHistory((v) => !v)}>History</button>
          {role === 'owner' && <button className={styles.inviteBtn} onClick={() => setShowInvite(true)}>Invite</button>}
          <button className={styles.saveBtn} onClick={handleSave}>Save</button>
        </div>
      </header>

      {notice && (
        <div className={styles.notice} role="alert">
          {notice} <button onClick={dismiss}>OK</button>
        </div>
      )}

      <div className={styles.editorWrap}>
        <div className={styles.editor} ref={attach} />
        {showHistory && (
          <HistoryPanel roomId={room.id} language={room.language} canRestore={canEdit} onRestore={restore} onClose={() => setShowHistory(false)} />
        )}
      </div>

      {result && (
        <div className={`${styles.outputPanel} ${result.ok ? styles.outputSuccess : styles.outputError}`}>
          <div className={styles.outputHeader}>
            <span className={styles.outputTitle}>{result.ok ? 'Output' : 'Failed'}</span>
            <button className={styles.outputClose} onClick={() => setResult(null)}>Close</button>
          </div>
          <pre className={styles.outputContent}>{result.output}</pre>
        </div>
      )}

      <StatusBar status={status} unsaved={unsaved} members={members} revision={revision} readOnly={role === 'viewer'} />
      {!showHistory && <GhostCompanion hasSuccess={ghost.success} hasError={ghost.error} lastSaved={ghost.saved} isTyping={isTyping} />}
      {showInvite && <InviteModal roomId={room.id} onClose={() => setShowInvite(false)} />}
    </div>
  );
}
