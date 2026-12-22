import { useCallback, useState } from 'react';
import InviteDrawer from './components/InviteDrawer.jsx';
import Topbar from './components/Topbar.jsx';
import UpgradeWizard from './components/UpgradeWizard.jsx';
import { initialMembers, initialPlan } from './lib/api.js';
import { useRoute } from './lib/useRoute.js';
import Invoices from './pages/Invoices.jsx';
import Overview from './pages/Overview.jsx';
import Settings from './pages/Settings.jsx';
import Team from './pages/Team.jsx';

export default function App() {
  const [path, navigate] = useRoute();
  const [workspaceName, setWorkspaceName] = useState('Acme Labs');
  const [planName, setPlanName] = useState(initialPlan);
  const [members, setMembers] = useState(initialMembers);
  const [openDialog, setOpenDialog] = useState(null); // 'upgrade' | 'invite' | null
  const [toast, setToast] = useState('');

  const closeDialog = useCallback(() => setOpenDialog(null), []);
  const openUpgrade = useCallback(() => setOpenDialog('upgrade'), []);
  const openInvite = useCallback(() => setOpenDialog('invite'), []);

  function handleInvited({ email, role }) {
    setMembers((current) => [...current, { name: email.split('@')[0], email, role }]);
    closeDialog();
    navigate('/team');
    setToast(`Invitation sent to ${email}`);
  }

  function handleRemoved(member) {
    setMembers((current) => current.filter((m) => m.email !== member.email));
    setToast(`${member.name} was removed`);
  }

  function renderPage() {
    switch (path) {
      case '/invoices':
        return <Invoices onToast={setToast} />;
      case '/team':
        return <Team members={members} onInvite={openInvite} onRemove={handleRemoved} />;
      case '/settings':
        return <Settings workspaceName={workspaceName} onSave={setWorkspaceName} onToast={setToast} />;
      default:
        return <Overview memberCount={members.length} onUpgrade={openUpgrade} />;
    }
  }

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Topbar
        path={path}
        navigate={navigate}
        planName={planName}
        onUpgrade={openUpgrade}
        onInvite={openInvite}
        onToast={setToast}
      />
      <main id="main" className="page">
        {toast && (
          <div className="banner banner-success toast" role="status">
            <span>{toast}</span>
            <button type="button" className="btn btn-quiet" onClick={() => setToast('')}>
              Dismiss
            </button>
          </div>
        )}
        {renderPage()}
      </main>
      {openDialog === 'upgrade' && <UpgradeWizard onClose={closeDialog} onUpgraded={setPlanName} />}
      {openDialog === 'invite' && <InviteDrawer onClose={closeDialog} onInvited={handleInvited} />}
    </>
  );
}
