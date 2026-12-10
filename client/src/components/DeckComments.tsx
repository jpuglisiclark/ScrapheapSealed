import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MAX_COMMENT, type DeckComment } from '../../../shared/types.ts';

const when = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

interface Props {
  /** This deck's comments, oldest first. */
  comments: DeckComment[];
  myDeckId: string;
  /** e.g. "your deck" or "Bob’s deck" */
  deckOwner: string;
  onPost: (text: string) => Promise<void>;
  onDelete: (c: DeckComment) => Promise<void>;
  /** Fetch the latest comments (when the thread popup opens). */
  onRefresh?: () => void;
}

/** A box to write a comment and the button that sends it. */
function CommentForm({ onPost, placeholder, autoFocus }: { onPost: (t: string) => Promise<void>; placeholder: string; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setError('');
    try {
      await onPost(t);
      setText('');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="comment-form" onSubmit={send}>
      <textarea
        value={text}
        rows={1}
        maxLength={MAX_COMMENT}
        placeholder={placeholder}
        aria-label="Write a comment"
        autoFocus={autoFocus}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Enter sends; Shift+Enter starts a new line.
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
      />
      <button className="btn primary small" disabled={busy || !text.trim()}>
        {busy ? '…' : 'Send'}
      </button>
      {error && <p className="error small">{error}</p>}
    </form>
  );
}

function CommentItem({ c, mine, onDelete }: { c: DeckComment; mine: boolean; onDelete: (c: DeckComment) => Promise<void> }) {
  return (
    <li className="comment">
      <div className="comment-meta">
        <b>{c.authorName}</b>
        <span className="muted" title={new Date(c.createdAt).toLocaleString()}>
          {when(c.createdAt)}
        </span>
        {mine && (
          <button type="button" className="comment-delete" title="Delete comment" aria-label="Delete comment" onClick={() => onDelete(c)}>
            ×
          </button>
        )}
      </div>
      <p>{c.text}</p>
    </li>
  );
}

/**
 * Comments under a deck on the results page. The newest show under the comment box, filling the
 * space down to the bottom of the deck; when they don't all fit, a button opens the whole thread.
 */
export function DeckComments({ comments, myDeckId, deckOwner, onPost, onDelete, onRefresh }: Props) {
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const areaRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const newestFirst = [...comments].reverse();

  useLayoutEffect(() => {
    const area = areaRef.current;
    const list = listRef.current;
    if (!area || !list) return setOverflows(false);
    const check = () => setOverflows(list.scrollHeight > area.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(area);
    ro.observe(list);
    return () => ro.disconnect();
  }, [comments.length]);

  return (
    <div className="deck-comments">
      <CommentForm onPost={onPost} placeholder="Add a comment…" />
      {comments.length > 0 && (
        <div className={`comment-area ${overflows ? 'clipped' : ''}`} ref={areaRef}>
          <ul className="comment-list" ref={listRef}>
            {newestFirst.map((c) => (
              <CommentItem key={c.id} c={c} mine={c.authorDeckId === myDeckId} onDelete={onDelete} />
            ))}
          </ul>
        </div>
      )}
      {overflows && (
        <button
          type="button"
          className="btn small view-thread"
          onClick={() => {
            onRefresh?.();
            setOpen(true);
          }}
        >
          View all {comments.length} comments
        </button>
      )}
      {open && <ThreadDialog comments={comments} myDeckId={myDeckId} deckOwner={deckOwner} onPost={onPost} onDelete={onDelete} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** The whole conversation about one deck, oldest first, with a box to reply at the bottom. */
function ThreadDialog({ comments, myDeckId, deckOwner, onPost, onDelete, onClose }: Omit<Props, 'onRefresh'> & { onClose: () => void }) {
  const endRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [comments.length]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role=alertdialog]')) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal thread-modal" role="dialog" aria-modal="true" aria-labelledby="thread-title">
        <div className="thread-head">
          <h2 id="thread-title">Comments on {deckOwner}</h2>
          <button type="button" className="btn small" onClick={onClose}>
            Close
          </button>
        </div>
        <ul className="comment-list thread">
          {comments.map((c) => (
            <CommentItem key={c.id} c={c} mine={c.authorDeckId === myDeckId} onDelete={onDelete} />
          ))}
          <li ref={endRef} aria-hidden className="thread-end" />
        </ul>
        <CommentForm onPost={onPost} placeholder="Reply…" autoFocus />
      </div>
    </div>
  );
}
