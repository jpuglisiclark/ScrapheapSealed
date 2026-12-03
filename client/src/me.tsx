import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Me } from './api.ts';
import { getAllIdentities, mergeIdentities, setLastName } from './identity.ts';

interface MeApi {
  /** Null when sign-in is off (decks are tied to this browser). */
  me: Me | null;
  /** Remember a name typed on a form (sign-in off only; signed-in names are permanent). */
  rememberName: (name: string) => void;
}

const Ctx = createContext<MeApi>({ me: null, rememberName: () => {} });
export const useMe = () => useContext(Ctx);

/**
 * Asks the server who's signed in (Cloudflare Access) before showing the app, and pulls in
 * all of the user's decks so they work on this device too. Decks this browser held from
 * before sign-in are sent along so they get attached to the user's email.
 */
export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [failed, setFailed] = useState('');

  useEffect(() => {
    const held = Object.values(getAllIdentities()).map(({ deckId, token }) => ({ deckId, token }));
    api
      .syncMe(held)
      .then((m) => {
        if (m.authEnabled) {
          mergeIdentities(m.decks ?? []);
          if (m.displayName) setLastName(m.displayName);
          setMe(m);
        } else setMe(null);
      })
      .catch((e) => setFailed(e.message));
  }, []);

  const rememberName = useCallback((name: string) => setLastName(name), []);

  if (failed)
    return (
      <main className="page">
        <div className="panel locked">
          <h1>Couldn’t sign you in</h1>
          <p className="muted">{failed}</p>
          <button className="btn primary" onClick={() => location.reload()}>Try again</button>
        </div>
      </main>
    );
  if (me === undefined) return null; // brief: waiting to hear who's signed in
  if (me && !me.displayName) return <ChooseName me={me} onChosen={(name) => setMe({ ...me, displayName: name })} />;
  return <Ctx.Provider value={{ me, rememberName }}>{children}</Ctx.Provider>;
}

/** First sign-in: pick the name other players will see. It's permanent. */
function ChooseName({ me, onChosen }: { me: Me; onChosen: (name: string) => void }) {
  const [name, setName] = useState(me.suggestedName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const m = await api.setDisplayName(name.trim());
      setLastName(m.displayName ?? name.trim());
      onChosen(m.displayName ?? name.trim());
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <main className="page join-page">
      <form className="panel join" onSubmit={save}>
        <p className="eyebrow">Welcome to Scrapheap Sealed</p>
        <h1>Choose your name</h1>
        <p className="muted">
          This is the name other players see on your decks. It’s linked to <b>{me.email}</b> and <b>can’t be changed later</b>.
        </p>
        <label>
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required autoFocus placeholder="e.g. Jess" />
        </label>
        {error && <div className="error">{error}</div>}
        <button className="btn primary big" disabled={busy || !name.trim()}>
          {busy ? 'Saving…' : 'Continue'}
        </button>
      </form>
    </main>
  );
}
