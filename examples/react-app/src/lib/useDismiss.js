import { useEffect } from 'react';

/** Close a popover on Escape or on a press outside `ref`. */
export function useDismiss(ref, isOpen, onDismiss) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => e.key === 'Escape' && onDismiss();
    const onPointerDown = (e) => !ref.current?.contains(e.target) && onDismiss();
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [ref, isOpen, onDismiss]);
}
