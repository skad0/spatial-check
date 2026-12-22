import { useCallback, useEffect, useRef, useState } from 'react';
import { useDismiss } from '../lib/useDismiss.js';

export default function ActionsMenu({ onUpgrade, onInvite, onToast }) {
  const [isOpen, setOpen] = useState(false);
  const rootRef = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, isOpen, close);

  const items = [
    ['Export CSV', () => onToast('CSV export queued')],
    ['Invite member', onInvite],
    ['Change plan', onUpgrade],
  ];

  useEffect(() => {
    if (isOpen) rootRef.current.querySelector('[role="menuitem"]').focus();
  }, [isOpen]);

  function handleArrowKeys(e) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll('[role="menuitem"]')];
    all.at((all.indexOf(document.activeElement) + step) % all.length).focus();
  }

  return (
    <div className="menu-anchor" ref={rootRef}>
      <button type="button" className="btn actions-trigger" aria-haspopup="menu" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
        Actions
      </button>
      {isOpen && (
        <div className="menu" role="menu" aria-label="Workspace actions" data-testid="actions-menu" onKeyDown={handleArrowKeys}>
          {items.map(([label, run]) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                run();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
