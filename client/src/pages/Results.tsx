import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import { getIdentity, notifyPoolsChanged } from '../identity.ts';
import { COLORS, COLOR_NAMES, poolTitle, possessive, shareUrl, type Color, type Deck, type DeckComment, type Pool, type PoolWithDecks } from '../../../shared/types.ts';
import { basicCard, groupBasics } from '../../../shared/layout.ts';
import { comparePool, type DeckAnalysis } from '../../../shared/analytics.ts';
import { CURVE_LABELS, curveBucket, exportDecklist, isLand } from '../../../shared/cards.ts';
import { CardTile } from '../components/Card.tsx';
import { ColorDots } from '../components/Mana.tsx';
import { DeckComments } from '../components/DeckComments.tsx';
import { useConfirm } from '../components/ConfirmDialog.tsx';
import { CopyButton } from './Lobby.tsx';

/** A submitted deck laid out in piles by mana value, then lands and basics. */
function DeckView({ a, pool }: { a: DeckAnalysis; pool: Pool }) {
  const basics = COLORS.flatMap((c) => Array.from({ length: a.deck.basics[c] }, (_, i) => basicCard(pool, `basic-${c}-${i + 1}`)));
  const cols = [
    ...CURVE_LABELS.map((l, i) => ({ label: `${l} mana`, cards: a.spells.filter((c) => curveBucket(c.cmc) === i + 1) })),
    { label: 'Lands', cards: [...a.cards.filter(isLand).sort((x, y) => x.name.localeCompare(y.name)), ...basics] },
  ].filter((c) => c.cards.length);
  return (
    <div className="deck-view">
      <div className="columns">
        {cols.map((col) => (
          <div className="column" key={col.label}>
            <div className="column-head">
              {col.label} <span className="muted">{col.cards.length}</span>
            </div>
            <div className="stack">
              {col.label === 'Lands'
                ? // Basics of one color show once, with a count
                  groupBasics(col.cards.map((c) => c.uid)).map(({ uid, ids }) => (
                    <CardTile
                      key={uid}
                      card={col.cards.find((c) => c.uid === uid)!}
                      badge={ids.length > 1 ? <span className="count-badge">×{ids.length}</span> : undefined}
                    />
                  ))
                : [...col.cards].sort((x, y) => x.cmc - y.cmc || x.name.localeCompare(y.name)).map((c) => <CardTile key={c.uid} card={c} />)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Stats box shown to the left of each deck. */
/** Bar chart: how many decks used each color (as a main color, or as a splash). */
function ColorBars({ title, counts, n }: { title: string; counts: { color: Color; count: number }[]; n: number }) {
  return (
    <section className="panel color-chart">
      <h2>{title}</h2>
      {counts.map(({ color, count }) => (
        <div className="color-row" key={color} title={`${COLOR_NAMES[color]}: ${count} of ${n} decks`}>
          <span className="color-row-label">
            <ColorDots colors={[color]} /> {COLOR_NAMES[color]}
          </span>
          <div className="color-track">{count > 0 && <div className={`color-fill main c-${color}`} style={{ width: `${(count / n) * 100}%` }} />}</div>
          <span className="color-row-value">
            {count} / {n}
          </span>
        </div>
      ))}
    </section>
  );
}

function DeckInfo({ a, pool, isMe, comments }: { a: DeckAnalysis; pool: Pool; isMe: boolean; comments: React.ReactNode }) {
  const inMain = new Set(a.deck.main);
  const decklist = exportDecklist(
    [...a.cards].sort((x, y) => x.cmc - y.cmc || x.name.localeCompare(y.name)),
    a.deck.basics,
    pool.cards.filter((c) => !inMain.has(c.uid)),
  );
  return (
    <div className="deck-info">
      <header>
        <h3>
          {a.deck.playerName}
          {isMe && <span className="you">you</span>}
        </h3>
        <div className="archetype">
          <ColorDots colors={a.mainColors} splash={a.splashColors} /> {a.archetype}
        </div>
      </header>
      <CopyButton text={decklist} label="Copy decklist" className="btn small copy-decklist" />
      <dl className="stats compact">
        <div><dt>Creatures</dt><dd>{a.creatures}</dd></div>
        <div><dt>Spells</dt><dd>{a.noncreatureSpells}</dd></div>
        <div><dt>Lands</dt><dd>{a.lands}</dd></div>
        <div><dt>Avg MV</dt><dd>{a.avgCmc.toFixed(2)}</dd></div>
      </dl>
      {a.deck.rating !== null && (
        <p className="pool-rating" title={`${a.deck.playerName} rated the pool ${a.deck.rating} out of 10`}>
          Pool rating <b>{a.deck.rating}</b>
          <span className="muted">/10</span>
        </p>
      )}
      {a.deck.notes && <blockquote className="notes">{a.deck.notes}</blockquote>}
      {a.total !== 40 && <p className="small muted">{a.total}-card deck</p>}
      {comments}
    </div>
  );
}


/** Old /p/:poolId/results links open the pool on the Past Pools page. */
export default function Results() {
  const { poolId = '' } = useParams();
  return <Navigate to={`/pools/${poolId}`} replace />;
}

/** How everyone built a pool: shown on the right of the Past Pools page. */
export function ResultsPanel({ poolId, title, isCreator, deckCount, onDeleted }: {
  poolId: string;
  /** e.g. "John’s Friday Night Pool", for the delete confirmation */
  title?: string;
  /** The viewer created this pool, so they may delete it. */
  isCreator?: boolean;
  /** How many decks are in the pool (for the delete confirmation). */
  deckCount?: number;
  onDeleted?: () => void;
}) {
  const me = getIdentity(poolId);
  const [data, setData] = useState<{ pool: PoolWithDecks; decks: Deck[] } | null>(null);
  const [comments, setComments] = useState<DeckComment[]>([]);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [dialog, confirmInApp] = useConfirm();

  // New comments show up live: check every few seconds while this page is open and visible
  // (and straight away when the tab comes back into view).
  const loaded = !!data;
  useEffect(() => {
    if (!loaded || !me) return;
    let stopped = false;
    const refresh = () => {
      if (document.hidden) return;
      api
        .comments(poolId, me.token)
        .then((cs) => {
          if (!stopped) setComments((prev) => (JSON.stringify(prev) === JSON.stringify(cs) ? prev : cs));
        })
        .catch(() => {});
    };
    const timer = setInterval(refresh, 5000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [poolId, loaded, me?.token]); // eslint-disable-line react-hooks/exhaustive-deps
  const [reopening, setReopening] = useState(false);
  const nav = useNavigate();

  /** Reopen my submitted deck for editing and go to the builder. */
  async function editMyDeck() {
    if (!me) return;
    // The submitted version stays in the results until the deck is submitted again.
    setReopening(true);
    try {
      await api.saveDeck(me.deckId, me.token, { submitted: false });
      nav(`/p/${poolId}/build`);
    } catch (e: any) {
      setReopening(false);
      setError({ status: 0, message: e.message });
    }
  }

  useEffect(() => {
    if (!me) return;
    api
      .results(poolId, me.token)
      .then((d) => {
        setData(d);
        setComments(d.comments ?? []);
      })
      .catch((e) => setError({ status: e instanceof ApiError ? e.status : 0, message: e.message }));
  }, [poolId]); // eslint-disable-line react-hooks/exhaustive-deps

  const cmp = useMemo(() => (data ? comparePool(data.pool, data.decks) : null), [data]);

  const [deleting, setDeleting] = useState(false);
  /** Creator only: permanently delete the pool and every deck in it, after confirming. */
  async function deletePool() {
    const decks = deckCount ?? data?.pool.decks.length ?? 0;
    const ok = await confirmInApp({
      title: 'Delete this pool?',
      message: `${title ?? 'This pool'} and ${decks === 1 ? 'its deck' : `all ${decks} decks in it`} will be deleted for everyone. This can’t be undone.`,
      confirmLabel: 'Delete pool',
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await api.deletePool(poolId, me?.token); // the site owner may delete pools they're not in
      notifyPoolsChanged();
      onDeleted?.();
    } catch (e: any) {
      setDeleting(false);
      setError({ status: 0, message: e.message });
    }
  }
  const deleteButton = isCreator && (
    <button type="button" className="btn danger" onClick={deletePool} disabled={deleting}>
      {deleting ? 'Deleting…' : 'Delete pool'}
    </button>
  );

  if (!me || error?.status === 403)
    return (
      <div className="locked panel">
        {dialog}
        <h2>{title ?? 'Results are locked'}</h2>
        <p>
          {me
            ? 'Submit your deck to see how everyone else built this pool.'
            : 'You’re not in this pool yet. Join it and submit a deck to see how everyone built it.'}
        </p>
        <div className="actions">
          <Link className="btn primary" to={me ? `/p/${poolId}/build` : `/p/${poolId}`}>
            {me ? 'Continue building' : 'Join this pool'}
          </Link>
          {deleteButton}
        </div>
      </div>
    );
  if (error) return <div className="error">{error.message}</div>;
  if (!data || !cmp) return <p className="muted">Crunching decks…</p>;

  const { pool } = data;
  const n = cmp.analyses.length;
  // Put me first so my deck is easy to find.
  const ordered = [...cmp.analyses].sort((x, y) => Number(y.deck.id === me.deckId) - Number(x.deck.id === me.deckId));
  const ratings = cmp.analyses.map((x) => x.deck.rating).filter((r): r is number => r !== null);
  const avgRating = ratings.length ? ratings.reduce((t, r) => t + r, 0) / ratings.length : 0;

  return (
    <div className="results">
      {dialog}
      <div className="results-head">
        <div>
          <p className="eyebrow results-pool">{poolTitle(pool)}</p>
          <h1>How everyone built this pool</h1>
        </div>
        <div className="results-actions">
          <CopyButton text={shareUrl(location.origin, poolId)} label="Share pool" />
          <button type="button" className="btn primary" onClick={editMyDeck} disabled={reopening}>
            {reopening ? 'Opening…' : 'Edit my deck'}
          </button>
          {deleteButton}
        </div>
      </div>

      <div className="results-summary">
        <p className="submitted-count">
          <b>{n}</b> {n === 1 ? 'deck' : 'decks'} submitted
        </p>
        {ratings.length > 0 && (
          <p className="avg-rating" title={`Average of ${ratings.length} ${ratings.length === 1 ? 'rating' : 'ratings'}: ${ratings.join(', ')}`}>
            Average pool rating <b>{avgRating.toFixed(1)}</b>
            <span className="muted">/10</span>
          </p>
        )}
      </div>

      <div className="color-charts">
        <ColorBars title="Main colors" counts={cmp.colors.map((c) => ({ color: c.color, count: c.main }))} n={n} />
        <ColorBars title="Splashed colors" counts={cmp.colors.map((c) => ({ color: c.color, count: c.splash }))} n={n} />
      </div>

      {n === 1 && <div className="callout">You’re the first to submit. As others finish, their decks and the comparisons will show up here.</div>}

      <section>
        <div className="section-head">
          <h2>The decks</h2>
        </div>
        <div className="deck-rows">
          {ordered.map((a) => (
            <article key={a.deck.id} className="deck-row panel">
              <DeckInfo
                a={a}
                pool={pool}
                isMe={a.deck.id === me.deckId}
                comments={
                  <DeckComments
                    comments={comments.filter((c) => c.deckId === a.deck.id)}
                    myDeckId={me.deckId}
                    deckOwner={a.deck.id === me.deckId ? 'your deck' : `${possessive(a.deck.playerName)} deck`}
                    onPost={async (text) => {
                      const c = await api.addComment(poolId, me.token, a.deck.id, text);
                      setComments((cs) => [...cs, c]);
                    }}
                    onDelete={async (c) => {
                      await api.deleteComment(c.id, me.token);
                      setComments((cs) => cs.filter((x) => x.id !== c.id));
                    }}
                    onRefresh={() => api.comments(poolId, me.token).then(setComments).catch(() => {})}
                  />
                }
              />
              <DeckView a={a} pool={pool} />
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
