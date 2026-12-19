import React, { useEffect, useState } from 'react';

export default function InviteDrawer({ onClose, onInvite }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('Editor');
  const [error, setError] = useState('');

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  function handleSend() {
    if (!email.trim() || !email.includes('@')) {
      setError('Enter a valid email address');
      return;
    }
    onInvite({ email: email.trim(), role });
  }

  return (
    <div
      className="backdrop backdrop-drawer"
      data-testid="invite-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="drawer-card" role="dialog" aria-modal="true" aria-label="Invite team member">
        <div className="dialog-head">
          <h2>Invite team member</h2>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        <p className="muted">Send a workspace invitation with role-based access.</p>

        {error ? (
          <div className="banner banner-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="field">
          <label htmlFor="invite-email">Member email</label>
          <input
            id="invite-email"
            className="input"
            type="email"
            placeholder="alex@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="invite-role">Role</label>
          <select
            id="invite-role"
            className="select"
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
            <option value="Admin">Admin</option>
            <option value="Editor">Editor</option>
            <option value="Viewer">Viewer</option>
          </select>
        </div>

        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSend}>
            Send Invite
          </button>
        </div>
      </div>
    </div>
  );
}
