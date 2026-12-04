import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.ts';
import { getIdentity, getLastName, markOpened, setIdentity, setLastName } from '../identity.ts';
import { poolTitle, type PoolWithDecks } from '../../../shared/types.ts';
import { NameField } from '../components/NameField.tsx';
import { useMe } from '../me.tsx';

export function CopyButton({
  text,
  label = 'Copy',
  className = 'btn',
  beforeCopy,
}: {
  text: string;
  label?: string;
  className?: string;
  /** Return false to cancel the copy (e.g. something must be filled in first). */
  beforeCopy?: () => boolean | Promise<boolean>;
}) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        if (beforeCopy && !(await beforeCopy())) return;
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          prompt('Copy this:', text);
        }
      }}
    >
      {done ? 'Copied ✓' : label}
    </button>
  );
}

/** Where a shared pool link lands: pick a name, then go straight to building. */
export default function Join() {
  const { poolId = '' } = useParams();
  const nav = useNavigate();
  const me = getIdentity(poolId);
  const [pool, setPool] = useState<PoolWithDecks | null>(null);
  const [error, setError] = useState('');
  const { me: signedIn, rememberName } = useMe();
  const [name, setName] = useState(signedIn?.displayName || getLastName());
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    if (!me)
      api
        .pool(poolId)
        .then((p) => {
          setPool(p);
          markOpened(poolId); // following a pool link puts it in the top bar
        })
        .catch((e) => setError(e.message));
  }, [poolId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (me) return <Navigate to={`/p/${poolId}/build`} replace />;
  if (error) return <main className="page"><div className="error">{error}</div></main>;
  if (!pool) return <main className="page"><p className="muted">Loading pool…</p></main>;

  async function join(e: React.FormEvent) {
    e.preventDefault();
    setJoining(true);
    try {
      const n = name.trim();
      setLastName(n);
      rememberName(n);
      setIdentity(poolId, await api.join(poolId, n));
      nav(`/p/${poolId}/build`);
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <main className="page join-page">
      <form onSubmit={join} className="panel join">
        <p className="eyebrow">{pool.setName} sealed pool · {pool.createdBy} invited you</p>
        <h1>{poolTitle(pool)}</h1>
        <p className="muted">
          {pool.boosterType === 'imported' ? 'Imported pool' : `${pool.packCount} ${pool.boosterType} boosters`} · {pool.cards.length} cards
          {pool.decks.length > 0 && ` · ${pool.decks.map((d) => d.playerName).join(', ')} building`}
        </p>
        <NameField value={name} onChange={setName} autoFocus />
        <button className="btn primary big" disabled={joining || !name.trim()}>
          Start building
        </button>
        <p className="muted small">Everyone’s decks stay hidden until you submit your own.</p>
      </form>
    </main>
  );
}
