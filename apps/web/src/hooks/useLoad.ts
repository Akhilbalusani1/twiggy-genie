import { useCallback, useEffect, useState } from 'react';
import { errorText } from '../services/api';

/** Loads data for a view. `key` changes re-run it, and a stale answer never replaces a newer one. */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, key: string) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    load(abort.signal).then(
      (data) => { if (!abort.signal.aborted) setState({ key, data }); },
      (err) => { if (!abort.signal.aborted) setState((s) => ({ key, error: errorText(err), data: s.key === key ? s.data : undefined })); },
    );
    return () => abort.abort();
    // `load` is a new closure on every render; `key` says when its inputs really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const setData = useCallback((data: T) => setState((s) => ({ key: s.key, data })), []);
  return { data: state.data, error: state.error, stale: state.key !== key, reload, setData };
}
