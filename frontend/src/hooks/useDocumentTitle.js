import { useEffect } from 'react';

export default function useDocumentTitle(title, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const prev = document.title;
    document.title = title ? `${title} - Homelabrrr` : 'Homelabrrr';
    return () => { document.title = prev; };
  }, [title, enabled]);
}
