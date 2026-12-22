import { useState } from 'react';
import Field from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';

export default function Settings({ workspaceName, onSave, onToast }) {
  const [saved, setSaved] = useState({ name: workspaceName, digest: 'weekly', alerts: true, newsletter: false });
  const [draft, setDraft] = useState(saved);
  const [isDeleting, setDeleting] = useState(false);
  const [confirmation, setConfirmation] = useState('');

  const hasChanges = JSON.stringify(draft) !== JSON.stringify(saved);
  const nameError = draft.name.trim() ? '' : 'Workspace name is required';
  const set = (patch) => setDraft({ ...draft, ...patch });

  function save(e) {
    e.preventDefault();
    if (nameError) return;
    setSaved(draft);
    onSave(draft.name);
    onToast('Settings saved');
  }

  return (
    <>
      <form className="card stack" noValidate onSubmit={save}>
        <h1>Settings</h1>
        <Field label="Workspace name" value={draft.name} error={nameError} onChange={(e) => set({ name: e.target.value })} />

        <fieldset>
          <legend>Email digest</legend>
          {['daily', 'weekly', 'never'].map((value) => (
            <label key={value} className="choice">
              <input type="radio" name="digest" checked={draft.digest === value} onChange={() => set({ digest: value })} />
              {value[0].toUpperCase() + value.slice(1)}
            </label>
          ))}
        </fieldset>

        <fieldset>
          <legend>Notifications</legend>
          <label className="choice">
            <input type="checkbox" role="switch" checked={draft.alerts} onChange={(e) => set({ alerts: e.target.checked })} />
            Overdue invoice alerts
          </label>
          <label className="choice">
            <input type="checkbox" checked={draft.newsletter} onChange={(e) => set({ newsletter: e.target.checked })} />
            Product newsletter
          </label>
        </fieldset>

        {hasChanges && (
          <div className="unsaved" role="status">
            <span>You have unsaved changes</span>
            <button type="button" className="btn" onClick={() => setDraft(saved)}>
              Discard
            </button>
            <button type="submit" className="btn btn-primary" disabled={Boolean(nameError)}>
              Save changes
            </button>
          </div>
        )}
      </form>

      <section className="card section-head danger-zone" aria-labelledby="danger-title">
        <div>
          <h2 id="danger-title">Delete workspace</h2>
          <p className="muted">Removes all invoices, members and settings.</p>
        </div>
        <button type="button" className="btn btn-danger" onClick={() => setDeleting(true)}>
          Delete workspace
        </button>
      </section>

      {isDeleting && (
        <Modal title={`Delete ${saved.name}?`} onClose={() => { setDeleting(false); setConfirmation(''); }}>
          <p>This cannot be undone. Type the workspace name to confirm.</p>
          <Field label={`Type "${saved.name}"`} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
          <footer className="dialog-foot">
            <button type="button" className="btn btn-danger" disabled={confirmation !== saved.name} onClick={() => { setDeleting(false); setConfirmation(''); onToast('Workspace scheduled for deletion'); }}>
              Delete forever
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
