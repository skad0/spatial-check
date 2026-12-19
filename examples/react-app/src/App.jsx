import React, { useEffect, useMemo, useRef, useState } from 'react';
import InviteDrawer from './components/InviteDrawer.jsx';
import UpgradeWizard from './components/UpgradeWizard.jsx';

const DEFAULT_INVOICES = [
  { id: 'INV-2026-101', customer: 'Acme Core', amount: '$49.00', status: 'Paid' },
  { id: 'INV-2026-102', customer: 'Acme Analytics', amount: '$199.00', status: 'Overdue' },
  { id: 'INV-2026-103', customer: 'Acme Mobile', amount: '$49.00', status: 'Paid' },
];

const DEFAULT_MEMBERS = [
  { name: 'Elena Novak', email: 'elena@acme.dev', role: 'Admin' },
  { name: 'Marcus Chen', email: 'marcus@acme.dev', role: 'Editor' },
  { name: 'Priya Patel', email: 'priya@acme.dev', role: 'Viewer' },
];

function readSeed() {
  try {
    const raw = window.localStorage.getItem('pulseboard_seed');
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore storage errors
  }
  return null;
}

function readBugMode() {
  try {
    return new URLSearchParams(window.location.search).get('bug') || '';
  } catch {
    return '';
  }
}

export default function App() {
  const seed = useMemo(() => readSeed(), []);
  const bugMode = useMemo(() => readBugMode(), []);

  const [activeTab, setActiveTab] = useState('overview'); // overview | invoices | team
  const [planName, setPlanName] = useState(seed?.planName || 'Starter Plan');
  const [members, setMembers] = useState(seed?.members || DEFAULT_MEMBERS);
  const [invoiceFilter, setInvoiceFilter] = useState('All');
  const [menuOpen, setMenuOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [toast, setToast] = useState('');

  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDocClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('click', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('click', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const filteredInvoices = useMemo(() => {
    if (invoiceFilter === 'All') return DEFAULT_INVOICES;
    return DEFAULT_INVOICES.filter((inv) => inv.status === invoiceFilter);
  }, [invoiceFilter]);

  function handleInviteComplete({ email, role }) {
    setMembers((prev) => [...prev, { name: email.split('@')[0], email, role }]);
    setInviteOpen(false);
    setActiveTab('team');
    setToast(`Invitation sent to ${email}`);
  }

  function handleUpgradeComplete({ planName: upgraded }) {
    setPlanName(upgraded);
    setToast(`Upgraded to ${upgraded}`);
  }

  return (
    <div className="app-shell">
      <header className={`topbar ${bugMode === 'popover-clip' ? 'bug-popover-clip' : ''}`} data-testid="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <h1 className="brand-title">PulseBoard</h1>
            <span className="plan-pill" data-testid="current-plan">
              {planName}
            </span>
          </div>

          <nav className="nav-tabs" role="tablist" aria-label="Workspace sections">
            <button
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={activeTab === 'overview'}
              onClick={() => setActiveTab('overview')}
            >
              Overview
            </button>
            <button
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={activeTab === 'invoices'}
              onClick={() => setActiveTab('invoices')}
            >
              Invoices
            </button>
            <button
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={activeTab === 'team'}
              onClick={() => setActiveTab('team')}
            >
              Team
            </button>
          </nav>

          <div className="topbar-actions" ref={menuRef}>
            <button
              type="button"
              className={`btn ${bugMode === 'tiny-target' ? 'btn-tiny-bug' : ''}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((v) => !v);
              }}
            >
              Actions
            </button>

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setMenuOpen(false);
                setWizardOpen(true);
              }}
            >
              Upgrade Plan
            </button>

            {menuOpen ? (
              <div className="popover-menu" role="menu" aria-label="Workspace actions" data-testid="actions-menu">
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setToast('CSV export queued');
                  }}
                >
                  Export CSV
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setActiveTab('team');
                    setInviteOpen(true);
                  }}
                >
                  Invite member
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setWizardOpen(true);
                  }}
                >
                  Billing settings
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <main className="main-content">
        {toast ? (
          <div className="banner banner-success" role="status">
            <span>{toast}</span>
            <button type="button" className="btn" onClick={() => setToast('')}>
              Dismiss
            </button>
          </div>
        ) : null}

        {activeTab === 'overview' && (
          <>
            <section
              className={`hero-card ${bugMode === 'mobile-overflow' ? 'bug-mobile-overflow' : ''}`}
              data-testid="overview-hero"
            >
              <div>
                <h2>Workspace Overview</h2>
                <p className="muted">Track billing health, active seats, and plan usage across teams.</p>
              </div>
              <button type="button" className="btn btn-primary" onClick={() => setWizardOpen(true)}>
                Start Upgrade
              </button>
            </section>

            <section
              className={`kpi-grid ${bugMode === 'peer-asymmetry' ? 'bug-peer-asymmetry' : ''}`}
              aria-label="Key metrics"
            >
              <article className="kpi-card" data-spatial-peer="kpi-card" data-testid="kpi-mrr">
                <span className="kpi-label">Monthly Spend</span>
                <span className="kpi-val">$297</span>
                <p className="muted">
                  {bugMode === 'template-leak' ? 'Invoice ref: {{invoice.raw_id}}' : '3 active subscriptions'}
                </p>
              </article>

              <article
                className={`kpi-card ${bugMode === 'peer-asymmetry' ? 'bug-tall' : ''}`}
                data-spatial-peer="kpi-card"
                data-testid="kpi-seats"
              >
                <span className="kpi-label">Active Seats</span>
                <span className="kpi-val">{members.length}</span>
                <p className="muted">Workspace members</p>
              </article>

              <article className="kpi-card" data-spatial-peer="kpi-card" data-testid="kpi-health">
                <span className="kpi-label">Payment Status</span>
                <span className="kpi-val">98%</span>
                <p className="muted">On-time settlements</p>
              </article>
            </section>
          </>
        )}

        {activeTab === 'invoices' && (
          <section className="panel" data-testid="invoices-panel">
            <div className="panel-head">
              <h3>Billing Invoices</h3>
              <div className="filter-bar" role="group" aria-label="Filter invoices">
                {['All', 'Paid', 'Overdue'].map((status) => (
                  <button
                    key={status}
                    type="button"
                    className="chip"
                    aria-pressed={invoiceFilter === status}
                    onClick={() => setInvoiceFilter(status)}
                  >
                    {status}
                  </button>
                ))}
              </div>
            </div>

            <div className="list-stack">
              {filteredInvoices.map((inv) => (
                <div className="list-row" key={inv.id} data-testid={`invoice-${inv.id}`}>
                  <div>
                    <strong>{inv.id}</strong>
                    <p className="muted">{inv.customer}</p>
                  </div>
                  <div className="filter-bar">
                    <strong>{inv.amount}</strong>
                    <span className={`status-badge ${inv.status === 'Paid' ? 'status-paid' : 'status-overdue'}`}>
                      {inv.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {activeTab === 'team' && (
          <section className="panel" data-testid="team-panel">
            <div className="panel-head">
              <h3>Team Directory</h3>
              <button type="button" className="btn btn-primary" onClick={() => setInviteOpen(true)}>
                Invite member
              </button>
            </div>

            <div className="list-stack">
              {members.map((m) => (
                <div className="list-row" key={m.email}>
                  <div>
                    <strong>{m.name}</strong>
                    <p className="muted">{m.email}</p>
                  </div>
                  <span className="plan-pill">{m.role}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {wizardOpen ? (
        <UpgradeWizard
          bugMode={bugMode}
          onClose={() => setWizardOpen(false)}
          onComplete={handleUpgradeComplete}
        />
      ) : null}

      {inviteOpen ? (
        <InviteDrawer onClose={() => setInviteOpen(false)} onInvite={handleInviteComplete} />
      ) : null}
    </div>
  );
}
