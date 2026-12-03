import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { PreviewProvider } from './components/Preview.tsx';
import { OpenPoolTabs } from './components/OpenPools.tsx';
import { MeProvider, useMe } from './me.tsx';
import Home from './pages/Home.tsx';
import Lobby from './pages/Lobby.tsx';
import Builder from './pages/Builder.tsx';
import Results from './pages/Results.tsx';
import Pools from './pages/Pools.tsx';
import Resume from './pages/Resume.tsx';

/** Signed-in email and a sign-out link (only when sign-in is on). */
function Account() {
  const { me } = useMe();
  if (!me?.email) return null;
  return (
    <div className="account">
      <span className="account-email" title={me.email}>
        <b>{me.displayName}</b> · {me.email}
      </span>
      {/* Cloudflare Access's sign-out page */}
      <a className="back" href="/cdn-cgi/access/logout">
        Sign out
      </a>
    </div>
  );
}

export default function App() {
  return (
    <MeProvider>
      <Shell />
    </MeProvider>
  );
}

function Shell() {
  const { pathname, search } = useLocation();
  const onNew = pathname === '/' && new URLSearchParams(search).get('tab') !== 'past';
  const onPast = pathname.startsWith('/pools');
  return (
    <PreviewProvider>
      <header className="site-header">
        <Link to="/" className="brand">
          <span className="brand-logo" aria-hidden /> Scrapheap Sealed
        </Link>
        <nav className="site-nav" aria-label="Main">
          <Link to="/" className={onNew ? 'on' : ''} aria-current={onNew ? 'page' : undefined}>
            New Pool
          </Link>
          <Link to="/pools" className={onPast ? 'on' : ''} aria-current={onPast ? 'page' : undefined}>
            Past Pools
          </Link>
        </nav>
        <OpenPoolTabs />
        <Account />
      </header>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/p/:poolId" element={<Lobby />} />
        <Route path="/p/:poolId/build" element={<Builder />} />
        <Route path="/p/:poolId/results" element={<Results />} />
        <Route path="/pools" element={<Pools />} />
        <Route path="/pools/:poolId" element={<Pools />} />
        <Route path="/p/:poolId/resume" element={<Resume />} />
        <Route path="*" element={<main className="page"><h1>Not found</h1><Link to="/">Go home</Link></main>} />
      </Routes>
    </PreviewProvider>
  );
}
