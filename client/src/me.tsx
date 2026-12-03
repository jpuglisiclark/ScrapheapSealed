import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Me } from './api.ts';
import { getAllIdentities, mergeIdentities, setLastName } from './identity.ts';

interface MeApi {
  /** Null when sign-in is off (decks are tied to this browser). */
  me: Me | null;
  /** Remember a newly typed display name locally (the server saves it as pools are opened/joined). */
  rememberName: (name: string) => void;
  /** Save a new display name. */
  changeName: (name: string) => Promise<void>;
}

const Ctx = createContext<MeApi>({ me: null, rememberName: () => {}, changeName: async () => {} });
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

  const rememberName = useCallback((name: string) => {
    setLastName(name);
    setMe((m) => (m ? { ...m, displayName: name } : m));
  }, []);
  const changeName = useCallback(async (name: string) => {
    const m = await api.setDisplayName(name);
    setLastName(name);
    setMe((cur) => (cur ? { ...cur, displayName: m.displayName } : cur));
  }, []);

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
  return <Ctx.Provider value={{ me, rememberName, changeName }}>{children}</Ctx.Provider>;
}
