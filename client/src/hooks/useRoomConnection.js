import { useCallback, useEffect, useRef, useState } from 'react';
import { applyRemote, removeGuestsExcept, replaceAll, showGuest } from '../collab/codemirror';
import { Session } from '../collab/session';
import { SOCKET_URL } from '../lib/urls';

const FINAL = {
  4001: 'Your sign-in has expired. Sign in again to continue.',
  4003: 'You do not have access to this room.',
  4004: 'This room does not exist.',
};

/**
 * Connects an editor to its room and keeps trying when the connection drops. Typing goes on meanwhile.
 * `getView` returns the CodeMirror view.
 */
export function useRoomConnection({ roomId, token, getView }) {
  const [state, setState] = useState({ status: 'connecting', unsaved: false, revision: 0, role: null, problem: null, notice: null });
  const [members, setMembers] = useState([]);
  const live = useRef(null);
  const patch = useCallback((change) => setState((old) => ({ ...old, ...change })), []);

  useEffect(() => {
    let socket;
    let retry;
    let attempt = 0;
    let stopped = false;
    let lastCursor = '';

    const send = (message) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));
    const sendCursor = () => {
      const view = getView();
      // Our text only equals the server's text while nothing is on its way.
      if (!view || !session.online || session.unsaved) return;
      const { anchor, head } = view.state.selection.main;
      const cursor = { type: 'cursor', anchor, head, revision: session.revision };
      if (JSON.stringify(cursor) === lastCursor) return;
      lastCursor = JSON.stringify(cursor);
      send(cursor);
    };

    const session = new Session({
      clientId: crypto.randomUUID(),
      send,
      onRemoteEdit: (op) => applyRemote(getView(), op),
      onReset: (text, lost) => {
        replaceAll(getView(), text);
        if (lost) patch({ notice: 'Your last change could not be saved. The text was reloaded.' });
      },
      onChange: () => {
        patch({ unsaved: session.unsaved, revision: session.revision ?? 0 });
        if (!session.unsaved) sendCursor();
      },
    });
    let timer;
    const cursorSoon = () => {
      if (!timer) timer = setTimeout(() => ((timer = null), sendCursor()), 80);
    };
    live.current = { session, cursorSoon, save: () => send({ type: 'save' }) };

    function connect() {
      clearTimeout(retry);
      if (stopped) return;
      const current = (socket = new WebSocket(SOCKET_URL));
      patch({ status: attempt ? 'offline' : 'connecting' });
      current.onopen = () =>
        current.send(JSON.stringify({ type: 'join', token, room: roomId, clientId: session.clientId, revision: session.revision }));
      current.onmessage = ({ data }) => {
        if (stopped || current !== socket) return;
        const message = JSON.parse(data);
        if (message.type === 'joined') {
          attempt = 0;
          lastCursor = '';
          session.joined(message);
          patch({ status: 'live', role: message.role, revision: message.revision });
        } else if (message.type === 'op') {
          if (session.receive(message)) patch({ revision: session.revision });
          else current.close(); // One is missing. Joining again brings it.
        } else if (message.type === 'presence') {
          setMembers(message.members);
          removeGuestsExcept(getView(), new Set(message.members.map((m) => m.id)));
        } else if (message.type === 'cursor' && message.revision <= session.revision) {
          const move = (position) => session.toLocal(position, message.revision);
          showGuest(getView(), { ...message, anchor: move(message.anchor), head: move(message.head) });
        }
      };
      current.onclose = ({ code }) => {
        if (stopped || current !== socket) return;
        session.disconnected();
        if (FINAL[code]) return patch({ status: 'closed', problem: FINAL[code] });
        if (code === 4400) session.refused();
        const wait = Math.min(10_000, 400 * 2 ** attempt) * (0.5 + Math.random() / 2);
        attempt += 1;
        patch({ status: 'offline' });
        retry = setTimeout(connect, wait);
      };
    }

    const hurry = () => {
      if (!session.online) {
        attempt = 0;
        connect();
      }
    };
    const warn = (event) => session.unsaved && event.preventDefault();
    window.addEventListener('online', hurry);
    window.addEventListener('beforeunload', warn);
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(timer);
      window.removeEventListener('online', hurry);
      window.removeEventListener('beforeunload', warn);
      socket.close();
    };
  }, [roomId, token, getView, patch]);

  const onEdit = useCallback((op) => live.current?.session.edit(op), []);
  const onMove = useCallback(() => live.current?.cursorSoon(), []);
  const save = useCallback(() => live.current?.save(), []);
  const dismiss = useCallback(() => patch({ notice: null }), [patch]);
  return { ...state, members, onEdit, onMove, save, dismiss };
}
