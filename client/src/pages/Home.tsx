import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.ts';
import { getLastName, setIdentity, setLastName } from '../identity.ts';
import type { SetInfo } from '../../../shared/types.ts';
import { NameField } from '../components/NameField.tsx';
import { useMe } from '../me.tsx';
import { ImportDialog } from '../components/ImportDialog.tsx';

function NewPool() {
  const nav = useNavigate();
  const [set, setSet] = useState<SetInfo | null>(null);
  const { me, rememberName } = useMe();
  const [importing, setImporting] = useState(false);
  const [name, setName] = useState(me?.displayName || getLastName());
  const [packCount, setPackCount] = useState(6);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.config().then((c) => setSet(c.set)).catch((e) => setError(e.message));
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const n = name.trim();
      setLastName(n);
      rememberName(n);
      const { id } = await api.createPool({ packCount, createdBy: n });
      setIdentity(id, await api.join(id, n));
      nav(`/p/${id}/build`);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <>
    <form className="panel create-form" onSubmit={create}>
      <p className="set-line">
        {set ? (
          <>
            <b>{set.name}</b> <span className="muted">({set.code.toUpperCase()}) · Play Boosters</span>
          </>
        ) : (
          <span className="muted">Loading set…</span>
        )}
      </p>
      <div className="row">
        <NameField value={name} onChange={setName} className="grow" />
        <label className="packs">
          Packs
          <input type="number" min={1} max={12} value={packCount} onChange={(e) => setPackCount(Number(e.target.value))} />
        </label>
      </div>
      {error && <div className="error">{error}</div>}
      <button className="btn primary big" disabled={busy || !set || !name.trim()}>
        {busy ? 'Opening packs…' : 'Open pool'}
      </button>
      <button type="button" className="btn big import-btn" onClick={() => setImporting(true)}>
        Import pool
      </button>
    </form>
    {/* Outside the form above: the popup has its own form, and forms can't be nested. */}
    {importing && (
      <ImportDialog
        nameMissing={!name.trim()}
        onClose={() => setImporting(false)}
        onImport={async (text) => {
          const n = name.trim();
          rememberName(n);
          const r = await api.importPool({ text, createdBy: n });
          setIdentity(r.id, r.deck);
          nav(`/p/${r.id}/build`);
        }}
      />
    )}
    </>
  );
}

export default function Home() {
  // Old links to the Past Pools tab (/?tab=past) go to the Past Pools page.
  const [params] = useSearchParams();
  if (params.get('tab') === 'past') return <Navigate to="/pools" replace />;
  return (
    <main className="page home">
      <h1 className="visually-hidden">New Pool</h1>
      <NewPool />
      <footer className="fineprint">
        Card data and images from Scryfall. Booster collation is an approximation. Not affiliated with Wizards of the Coast.
      </footer>
    </main>
  );
}
