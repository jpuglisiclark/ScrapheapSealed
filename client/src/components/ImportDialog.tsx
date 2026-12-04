import { useEffect, useRef, useState } from 'react';

const EXAMPLE = `Deck
1 Captain Jean-Luc Picard (TRK) 7
2 Shuttle Ace (TRK) 36
17 Island

Sideboard
1 Moopsy (TRK) 207
…`;

/**
 * Popup for pasting a pool exported from MTG Arena or MTGO (or picking an MTGO .dek/.txt file).
 * `onImport` resolves when the pool is created, or throws with a message to show.
 */
export function ImportDialog({ onImport, onClose, nameMissing }: { onImport: (text: string) => Promise<void>; onClose: () => void; nameMissing: boolean }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    areaRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, busy]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onImport(text);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form className="modal wide import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title" onSubmit={submit}>
        <h2 id="import-title">Import a pool</h2>
        <p>
          Paste a sealed pool exported from <b>MTG Arena</b> or <b>MTGO</b>. If it includes a deck (a deck plus a sideboard), your deck
          starts out built that way.
        </p>
        <textarea
          ref={areaRef}
          className="import-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={EXAMPLE}
          spellCheck={false}
          aria-label="Pool to import"
        />
        <div className="import-file">
          <label className="link-like">
            Or choose a file (.dek or .txt)
            <input
              type="file"
              accept=".dek,.txt,text/plain,application/xml"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setText(await f.text());
                e.target.value = '';
              }}
            />
          </label>
        </div>
        {nameMissing && <div className="error">Enter your name on the New Pool form first.</div>}
        {error && <div className="error import-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !text.trim() || nameMissing}>
            {busy ? 'Importing…' : 'Import pool'}
          </button>
        </div>
      </form>
    </div>
  );
}
