import { useEffect, useState } from 'react';
import { retryPending, syncStatus } from '../data/cloudStore.js';

export default function SyncNotice() {
  const [state, setState] = useState(syncStatus);
  useEffect(() => {
    const refresh = () => setState(syncStatus());
    refresh();
    window.addEventListener('storage', refresh);
    window.addEventListener('clinic-sync-status', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('clinic-sync-status', refresh);
    };
  }, []);
  const { count, failed, storageError, conflict } = state;
  if (!count && !storageError) return null;
  const message = storageError ? 'Browser storage is full or blocked. Keep this page open and check your entry.'
    : conflict ? 'A record changed elsewhere. Your local changes are pending. Review the record before editing again.'
    : failed ? 'Saved on this device. Waiting to sync with the server.'
    : 'Saving to server…';
  return <div className="sync-notice" role="status">
    {message}
    {failed && <button type="button" className="pill" onClick={retryPending}>Retry sync</button>}
  </div>;
}
