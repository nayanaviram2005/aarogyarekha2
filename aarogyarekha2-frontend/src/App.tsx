import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { warmApi } from './lib/warm';
import { AuthProvider, useAuth } from './auth/AuthProvider';
import { EncounterPage } from './screens/EncounterPage';
import { HomePage } from './screens/HomePage';
import { DoctorHomePage } from './screens/DoctorHomePage';
import { DoctorEncounterPage } from './screens/DoctorEncounterPage';
import { RoleHome } from './screens/RoleHome';
import { IntakePage } from './screens/IntakePage';
import { Shell } from './screens/Shell';
import { ScenariosPage } from './screens/ScenariosPage';
import { CampBatchPage } from './screens/CampBatchPage';
import { OfflinePage } from './screens/OfflinePage';
import { SettingsPage } from './screens/SettingsPage';
import { AdminPage } from './screens/AdminPage';
import { MoveRecordsPage } from './screens/MoveRecordsPage';
import { PlatformPage } from './screens/PlatformPage';
import { ReferralsPage } from './screens/ReferralsPage';
import { OutbreakPage } from './screens/OutbreakPage';
import { BreakGlassPage } from './screens/BreakGlassPage';
import { NoticeBars } from './components/HackathonBar';
import { I18nProvider } from './i18n/I18n';
import { SignIn } from './screens/SignIn';
import { Landing } from './screens/Landing';

function Gate() {
  const { status, demo } = useAuth();
  useEffect(() => { if (status === 'signedOut' && !demo) warmApi(__API_URL__); }, [status, demo]);
  if (status === 'loading') return <p style={{ padding: 24 }} role="status">Loading…</p>;
  if (status === 'signedOut') return <Routes><Route index element={<Landing />} /><Route path="*" element={<SignIn />} /></Routes>;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<RoleHome />} />
        <Route path="queue" element={<HomePage />} />
        <Route path="doctor" element={<DoctorHomePage />} />
        <Route path="doctor/encounters/:id" element={<DoctorEncounterPage />} />
        <Route path="intake" element={<IntakePage />} />
        <Route path="scenarios" element={<ScenariosPage />} />
        <Route path="camp" element={<CampBatchPage />} />
        <Route path="offline" element={<OfflinePage />} />
        <Route path="admin" element={<AdminPage />} />
        <Route path="move-records" element={<MoveRecordsPage />} />
        <Route path="platform" element={<PlatformPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="referrals" element={<ReferralsPage />} />
        <Route path="outbreak" element={<OutbreakPage />} />
        <Route path="emergency" element={<BreakGlassPage />} />
        <Route path="encounters/:id" element={<EncounterPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return <BrowserRouter><I18nProvider><AuthProvider><div className="app-root"><NoticeBars /><Gate /></div></AuthProvider></I18nProvider></BrowserRouter>;
}
