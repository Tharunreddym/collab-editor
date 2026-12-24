import styles from './StatusBar.module.css';

const STATUS = {
  connecting: { label: 'Connecting', color: 'var(--violet)' },
  live: { label: 'Live', color: 'var(--emerald)' },
  offline: { label: 'Offline', color: 'var(--orange)' },
  closed: { label: 'Disconnected', color: 'var(--red)' },
};

function saveState(status, unsaved) {
  if (status === 'offline') return unsaved ? 'Your typing is kept and goes out when you are back' : 'Trying to reconnect';
  if (status !== 'live') return '';
  return unsaved ? 'Saving' : 'All changes saved';
}

export default function StatusBar({ status, unsaved, members, revision, readOnly }) {
  const { label, color } = STATUS[status];
  return (
    <div className={styles.bar} role="status">
      <div className={styles.indicator}>
        <div className={`${styles.dot} ${status === 'connecting' ? styles.dotConnecting : ''}`} style={{ background: color }} />
        <span className={styles.label} style={{ color }}>{label}</span>
      </div>
      <span className={styles.info} data-testid="save-state">{saveState(status, unsaved)}</span>
      {readOnly && <span className={styles.info}>You can read, not edit</span>}
      <span className={styles.hint}>{members.length} here, version {revision}</span>
    </div>
  );
}
