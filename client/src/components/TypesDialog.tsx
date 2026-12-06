import { useEffect, useRef, useState } from 'react';
import { typeBreakdown } from '../../../shared/cards.ts';

/** "Detailed Card Types": how many of each card type and creature type are in the deck (or the whole pool). */
export function TypesDialog({ deck, pool, onClose }: { deck: { typeLine: string }[]; pool: { typeLine: string }[]; onClose: () => void }) {
  const [scope, setScope] = useState<'deck' | 'pool'>('deck');
  const closeRef = useRef<HTMLButtonElement>(null);
  const cards = scope === 'deck' ? deck : pool;
  const { types, legendary, creatureTypes } = typeBreakdown(cards);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal types-modal" role="dialog" aria-modal="true" aria-labelledby="types-title">
        <div className="types-head">
          <h2 id="types-title">Detailed Card Types</h2>
          <div className="seg" role="group" aria-label="Count cards in">
            <button type="button" className={scope === 'deck' ? 'on' : ''} aria-pressed={scope === 'deck'} onClick={() => setScope('deck')}>
              Deck
            </button>
            <button type="button" className={scope === 'pool' ? 'on' : ''} aria-pressed={scope === 'pool'} onClick={() => setScope('pool')}>
              Whole pool
            </button>
          </div>
        </div>
        <p className="muted small">
          {cards.length} {cards.length === 1 ? 'card' : 'cards'}. A card with two types (like an artifact creature) counts for both.
        </p>
        {cards.length === 0 ? (
          <p className="muted">No cards in your deck yet.</p>
        ) : (
          <div className="types-cols">
            <section>
              <h3>Card types</h3>
              <ul className="type-counts">
                {types.map(([t, n]) => (
                  <li key={t}>
                    <span>{t}</span>
                    <b>{n}</b>
                  </li>
                ))}
                {legendary > 0 && (
                  <li className="sub">
                    <span>Legendary</span>
                    <b>{legendary}</b>
                  </li>
                )}
              </ul>
            </section>
            <section>
              <h3>Creature types</h3>
              {creatureTypes.length ? (
                <ul className="type-counts scroll">
                  {creatureTypes.map(([t, n]) => (
                    <li key={t}>
                      <span>{t}</span>
                      <b>{n}</b>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">No creatures.</p>
              )}
            </section>
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="btn primary" ref={closeRef} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
