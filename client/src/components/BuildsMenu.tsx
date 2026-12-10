import { useEffect, useRef, useState } from 'react';
import { MAX_BUILD_NAME, MAX_SAVED_BUILDS, type SavedBuild } from '../../../shared/types.ts';

const timeAgo = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/**
 * "Builds" button and menu: save the current deck as a named build, and switch between saved
 * builds. Saving with the name of an existing build updates that build.
 */
export function BuildsMenu({
  builds,
  current,
  modified,
  canLoad,
  cardCount,
  onSave,
  onNew,
  onLoad,
  onDelete,
}: {
  builds: SavedBuild[];
  /** The build that was last saved or loaded, if any. */
  current: SavedBuild | null;
  /** The deck has changed since `current` was saved or loaded. */
  modified: boolean;
  canLoad: boolean;
  cardCount: (b: SavedBuild) => number;
  onSave: (name: string) => Promise<void>;
  /** Clear the deck and start a fresh, unsaved build. */
  onNew: () => void;
  onLoad: (b: SavedBuild) => void;
  onDelete: (b: SavedBuild) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const defaultName = () => {
    if (current) return current.name;
    for (let i = builds.length + 1; ; i++) if (!builds.some((b) => b.name.toLowerCase() === `build ${i}`)) return `Build ${i}`;
  };

  useEffect(() => {
    if (!open) return;
    setName(defaultName());
    setError('');
    requestAnimationFrame(() => inputRef.current?.select());
    const away = (e: PointerEvent) => {
      // Clicks in the app's confirm popups (e.g. "Delete build?") don't close the menu.
      if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as Element).closest?.('.modal-backdrop')) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.modal-backdrop')) {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const trimmed = name.replace(/\s+/g, ' ').trim();
  const existing = builds.find((b) => b.name.toLowerCase() === trimmed.toLowerCase());
  const full = !existing && builds.length >= MAX_SAVED_BUILDS;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!trimmed || full) return;
    setBusy(true);
    setError('');
    try {
      await onSave(trimmed);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="builds-menu" ref={ref}>
      <button
        type="button"
        className={`btn small builds-btn ${open ? 'on' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title="Save this deck as a build, or switch to another saved build"
      >
        {current ? (
          <>
            Build: <b>{current.name}</b>
            {modified && <span className="modified-dot" title="Changed since saved" />}
          </>
        ) : builds.length ? (
          `Saved builds (${builds.length})`
        ) : (
          'Save build'
        )}
        <span aria-hidden> ▾</span>
      </button>
      {open && (
        <div className="builds-pop panel" role="dialog" aria-label="Saved builds">
          <form className="builds-save" onSubmit={save}>
            <input
              ref={inputRef}
              value={name}
              maxLength={MAX_BUILD_NAME}
              onChange={(e) => setName(e.target.value)}
              placeholder="Build name"
              aria-label="Build name"
            />
            <button className="btn primary small" disabled={busy || !trimmed || full}>
              {busy ? 'Saving…' : existing ? 'Update' : 'Save'}
            </button>
          </form>
          {!existing && (
            <p className="muted small builds-hint">
              {full ? `You can save up to ${MAX_SAVED_BUILDS} builds. Delete one to save another.` : 'Saves your current deck and notes. Your submitted deck doesn’t change.'}
            </p>
          )}
          <button
            type="button"
            className="btn small new-build"
            disabled={!canLoad}
            title={canLoad ? 'Clear the deck and start a new build' : 'Choose Edit to start a new build'}
            onClick={() => {
              setOpen(false);
              onNew();
            }}
          >
            + New Build
          </button>
          {error && <p className="error small">{error}</p>}
          {builds.length > 0 && (
            <ul className="builds-list">
              {builds.map((b) => {
                const isCurrent = current?.id === b.id;
                return (
                  <li key={b.id} className={isCurrent ? 'current' : ''}>
                    <button
                      type="button"
                      className="build-load"
                      disabled={!canLoad || (isCurrent && !modified)}
                      title={!canLoad ? 'Choose Edit to switch builds' : isCurrent && !modified ? 'This is the build you’re looking at' : `Switch to ${b.name}`}
                      onClick={() => {
                        onLoad(b);
                        setOpen(false);
                      }}
                    >
                      <span className="build-name">
                        {b.name}
                        {isCurrent && <span className="chip">{modified ? 'changed' : 'current'}</span>}
                      </span>
                      <span className="muted small">
                        {cardCount(b)} cards · {timeAgo(b.savedAt)}
                      </span>
                    </button>
                    <button type="button" className="build-delete" aria-label={`Delete ${b.name}`} title="Delete build" onClick={() => onDelete(b)}>
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
