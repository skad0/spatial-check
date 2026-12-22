import { useCallback, useEffect, useState } from 'react';

/** Minimal History API router. Keeps the query string, so `?bug=` survives navigation. */
export function useRoute() {
  const [path, setPath] = useState(window.location.pathname);

  useEffect(() => {
    const onPopState = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((to) => {
    window.history.pushState(null, '', to + window.location.search);
    setPath(to);
    window.scrollTo(0, 0);
  }, []);

  return [path, navigate];
}
