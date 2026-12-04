import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type OpenableSet } from '../api.ts';
import { getLastName, setIdentity, setLastName } from '../identity.ts';
import { NameField } from '../components/NameField.tsx';
import { useMe } from '../me.tsx';
import { ImportDialog } from '../components/ImportDialog.tsx';

/** Sets grouped by release year, newest first. */
function byYear(sets: OpenableSet[]): [string, OpenableSet[]][] {
  const groups = new Map<string, OpenableSet[]>();
  for (const s of [...sets].sort((a, b) => (b.releasedAt || '').localeCompare(a.releasedAt || ''))) {
    const y = s.releasedAt?.slice(0, 4) || 'Other';
    groups.set(y, [...(groups.get(y) ?? []), s]);
  }
  return [...groups];
}

function NewPool() {
  const nav = useNavigate();
  const [sets, setSets] = useState<OpenableSet[]>([]);
  const [setCode, setSetCode] = useState('');
  const set = sets.find((s) => s.code === setCode) ?? null;
  const { me, rememberName } = useMe();
  const [importing, setImporting] = useState(false);
  const [name, setName] = useState(me?.displayName || getLastName());
  const [packCount, setPackCount] = useState(6);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .config()
      .then((c) => {
        setSets(c.sets.some((s) => s.code === c.set.code) ? c.sets : [c.set, ...c.sets]);
        setSetCode(c.set.code);
      })
      .catch((e) => setError(e.message));
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const n = name.trim();
      setLastName(n);
      rememberName(n);
      const { id } = await api.createPool({ packCount, createdBy: n, setCode });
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
      {set ? (
        <label className="set-pick">
          <span>
            Set <span className="muted">· {set.boosterType === 'draft' ? 'Draft Boosters' : 'Play Boosters'}</span>
          </span>
          <select value={setCode} onChange={(e) => setSetCode(e.target.value)}>
            {byYear(sets).map(([year, list]) => (
              <optgroup key={year} label={year}>
                {list.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name} ({s.code.toUpperCase()})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      ) : (
        <p className="set-line">
          <span className="muted">Loading sets…</span>
        </p>
      )}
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
