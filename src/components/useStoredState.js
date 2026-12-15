import { useEffect, useState } from 'react';
import { mergeState, StateConflict } from '../../server/mergeState.js';

// A refresh is a read, never a write. Persist inside the user action so that
// navigating away before React's next effect cannot discard an edit.
export function useStoredState(key, read, write = next => window.localStorage.setItem(key, JSON.stringify(next)), paused = false, related = []) {
  const [state, display] = useState(() => ({ value: read(), raw: window.localStorage.getItem(key) }));

  function prepare(change) {
    const next = typeof change === 'function' ? change(state.value) : change;
    if (state.raw === window.localStorage.getItem(key)) return next;
    try {
      return mergeState(state.value, next, read());
    } catch (error) {
      if (error instanceof StateConflict) window.alert('This record changed elsewhere. Check the latest entry before saving. Your edit was not applied.');
      throw error;
    }
  }

  function show(value) {
    display({ value, raw: window.localStorage.getItem(key) });
  }

  function save(change) {
    const next = prepare(change);
    write(next, state.value);
    show(next);
  }

  useEffect(() => {
    if (paused) return;
    function refresh(event) {
      if (related.some(other => event.key === other || event.detail?.keys?.includes(other))) {
        show(read());
        return;
      }
      if (event.key && event.key !== key) return;
      if (event.detail?.keys && !event.detail.keys.includes(key)) return;
      const raw = window.localStorage.getItem(key);
      if (raw !== state.raw) show(read());
    }
    refresh({});
    window.addEventListener('storage', refresh);
    window.addEventListener('moms-pathshala:cloud-hydrated', refresh);
    window.addEventListener('moms-pathshala:journey-updated', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('moms-pathshala:cloud-hydrated', refresh);
      window.removeEventListener('moms-pathshala:journey-updated', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [key, state, paused]);
  return [state.value, save, prepare, show];
}
