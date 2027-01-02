import { useParams } from 'react-router-dom';
import AccountSecuritySection from '../components/account/AccountSecuritySection.jsx';
import ApiTokensSection from '../components/account/ApiTokensSection.jsx';
import ConnectionSection from '../components/account/ConnectionSection.jsx';
import NotificationsSection from '../components/account/NotificationsSection.jsx';
import ProfileSection from '../components/account/ProfileSection.jsx';
import Callout from '../components/Callout.jsx';
import Layout from '../components/Layout.jsx';
import Page from '../components/Page.jsx';
import ConsoleSettingsForm from '../components/ssh/ConsoleSettingsForm.jsx';
import Tabs from '../components/Tabs.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';

const SECTIONS = [
  { path: '', label: 'Profile and security', about: 'Your name, your password and how you sign in.' },
  { path: 'console', label: 'SSH console', about: 'How the browser console looks and behaves for you, on every VM.' },
  { path: 'notifications', label: 'Notifications', about: 'What the portal tells you, and where.' },
  { path: 'api', label: 'API access', about: 'Tokens for scripts, and how the portal sees your connection.' },
];
const TABS = SECTIONS.map(({ path, label }) => ({ to: path ? `/account/${path}` : '/account', label, end: true }));

export default function AccountPage() {
  const { user } = useAuth();
  // Until 2FA is set up everything else is refused, so there is only one thing to do here.
  const setupOnly = !!(user?.twoFactorSetupRequired || (user?.require2fa && !user?.twoFactorEnabled));
  const { section = '' } = useParams();
  const current = (!setupOnly && SECTIONS.find((item) => item.path === section)) || SECTIONS[0];

  return (
    <Layout>
      <Page title="Account" about={setupOnly ? undefined : current.about} width="form" tabs={!setupOnly && <Tabs label="Account sections" items={TABS} />}>
        {setupOnly && <Callout tone="warning" title="Set up two-factor authentication first">Your account needs it. Once it is on, the rest of the portal opens.</Callout>}
        {current.path === '' && !setupOnly && <ProfileSection />}
        {current.path === '' && <AccountSecuritySection setupOnly={setupOnly} />}
        {current.path === 'console' && <ConsoleSettingsForm />}
        {current.path === 'notifications' && <NotificationsSection />}
        {current.path === 'api' && <><ApiTokensSection /><ConnectionSection /></>}
      </Page>
    </Layout>
  );
}
