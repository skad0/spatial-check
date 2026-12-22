import { useCallback, useRef, useState } from 'react';
import { useDismiss } from '../lib/useDismiss.js';
import ActionsMenu from './ActionsMenu.jsx';

const LINKS = [
  ['/', 'Overview'],
  ['/invoices', 'Invoices'],
  ['/team', 'Team'],
  ['/settings', 'Settings'],
];

export default function Topbar({ path, navigate, planName, onUpgrade, onInvite, onToast }) {
  const [isNavOpen, setNavOpen] = useState(false);
  const navRef = useRef(null);
  const closeNav = useCallback(() => setNavOpen(false), []);
  useDismiss(navRef, isNavOpen, closeNav);

  function handleNavigate(e, to) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return; // let the browser open a new tab
    e.preventDefault();
    closeNav();
    navigate(to);
  }

  const links = LINKS.map(([to, label]) => (
    <a key={to} href={to} aria-current={path === to ? 'page' : undefined} onClick={(e) => handleNavigate(e, to)}>
      {label}
    </a>
  ));

  return (
    <header className="topbar" data-testid="topbar">
      <div className="topbar-inner">
        <button type="button" className="btn nav-toggle" aria-label="Menu" aria-expanded={isNavOpen} onClick={() => setNavOpen(true)}>
          <svg width="18" height="14" viewBox="0 0 18 14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M0 1h18M0 7h18M0 13h18" />
          </svg>
        </button>
        <div className="brand">
          <span className="brand-name">PulseBoard</span>
          <span className="pill" data-testid="current-plan">
            {planName}
          </span>
        </div>
        <nav className="nav-inline" aria-label="Main">
          {links}
        </nav>
        <div className="topbar-actions">
          <ActionsMenu onUpgrade={onUpgrade} onInvite={onInvite} onToast={onToast} />
          <button type="button" className="btn btn-primary" onClick={onUpgrade}>
            Upgrade
          </button>
        </div>
      </div>
      {/* Stays in the DOM while closed so it can slide; `inert` keeps it out of reach. */}
      <nav ref={navRef} className="nav-drawer" data-open={isNavOpen} inert={!isNavOpen} aria-label="Mobile">
        {links}
      </nav>
    </header>
  );
}
