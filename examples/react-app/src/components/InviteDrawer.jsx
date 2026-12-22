import { useState } from 'react';
import Field from './Field.jsx';
import Modal from './Modal.jsx';

export default function InviteDrawer({ onClose, onInvited }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('Editor');
  const [error, setError] = useState('');

  function handleSubmit(e) {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) setError('Enter a valid email address');
    else onInvited({ email, role });
  }

  return (
    <Modal title="Invite team member" variant="drawer" onClose={onClose}>
      <p className="muted">They get an email with a link to join this workspace.</p>
      <form noValidate className="stack" onSubmit={handleSubmit}>
        <Field label="Member email" type="email" placeholder="alex@company.com" value={email} error={error} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Role" as="select" value={role} onChange={(e) => setRole(e.target.value)}>
          <option>Admin</option>
          <option>Editor</option>
          <option>Viewer</option>
        </Field>
        <footer className="dialog-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Send invite
          </button>
        </footer>
      </form>
    </Modal>
  );
}
