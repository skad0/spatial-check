import { useEffect, useId, useRef } from 'react';

/**
 * Native <dialog>: the browser traps focus, closes on Escape and makes the page behind it inert.
 * `variant="drawer"` slides in from the right.
 */
export default function Modal({ title, onClose, variant = 'modal', children }) {
  const ref = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const opener = document.activeElement;
    if (!ref.current.open) ref.current.showModal();
    // Unmounting removes the dialog. Calling close() here would also fire `onClose` when StrictMode
    // re-runs this effect, and shut the dialog as soon as it opens.
    return () => opener?.focus();
  }, []);

  return (
    <dialog
      ref={ref}
      className={variant}
      aria-labelledby={titleId}
      onClose={onClose}
      // A press on the backdrop targets the dialog itself; anything inside targets a descendant.
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Close
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
