import { useState } from 'react';
import Modal from '../components/Modal.jsx';

export default function Team({ members, onInvite, onRemove }) {
  const [removing, setRemoving] = useState(null);

  function confirmRemoval() {
    onRemove(removing);
    setRemoving(null);
  }

  return (
    <section className="card stack">
      <div className="section-head">
        <h1>Team</h1>
        <button type="button" className="btn btn-primary" onClick={onInvite}>
          Invite member
        </button>
      </div>
      <ul className="members">
        {members.map((m) => (
          <li key={m.email}>
            <div>
              <strong>{m.name}</strong>
              <p className="muted">{m.email}</p>
            </div>
            <span className="pill">{m.role}</span>
            <button type="button" className="btn btn-quiet" aria-label={`Remove ${m.name}`} disabled={m.role === 'Admin'} onClick={() => setRemoving(m)}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      {removing && (
        <Modal title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p>They lose access to this workspace immediately. You can invite them again later.</p>
          <footer className="dialog-foot">
            <button type="button" className="btn" onClick={() => setRemoving(null)}>
              Keep member
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmRemoval}>
              Remove from workspace
            </button>
          </footer>
        </Modal>
      )}
    </section>
  );
}
