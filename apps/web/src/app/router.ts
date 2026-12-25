import { useSyncExternalStore } from 'react';
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
window.addEventListener('popstate', notify);
export function go(path: string) {
  if (path !== location.pathname) history.pushState(null, '', path);
  notify();
  window.scrollTo(0, 0);
}
export const usePath = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => location.pathname);
