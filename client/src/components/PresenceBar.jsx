import styles from './PresenceBar.module.css';

/** One circle per person, even when they have the room open twice. */
export default function PresenceBar({ members, currentUserId }) {
  const people = [...new Map(members.map((m) => [m.userId, m])).values()];
  return (
    <ul className={styles.bar} aria-label="People here">
      {people.map((m, i) => (
        <li
          key={m.userId}
          className={styles.avatar}
          style={{ background: m.color, borderColor: m.userId === currentUserId ? 'rgba(255,255,255,0.5)' : 'var(--bg)', zIndex: people.length - i }}
        >
          {m.username[0].toUpperCase()}
          <span className={styles.tooltip}>{m.username}{m.userId === currentUserId ? ' (you)' : ''}</span>
        </li>
      ))}
    </ul>
  );
}
