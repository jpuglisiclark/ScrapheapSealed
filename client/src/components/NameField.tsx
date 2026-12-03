import { useState } from 'react';
import { useMe } from '../me.tsx';

/**
 * "Your name" input. When signed in with a known name it just says who you are,
 * with a Change link, so you don't have to type it every time.
 */
export function NameField({ value, onChange, autoFocus, className }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; className?: string }) {
  const { me } = useMe();
  const [editing, setEditing] = useState(false);
  if (me?.displayName && !editing)
    return (
      <div className={`signed-in-as ${className ?? ''}`}>
        <span className="muted">Playing as</span> <b>{value || me.displayName}</b>{' '}
        <button
          type="button"
          className="link"
          onClick={() => {
            onChange(value || me.displayName || '');
            setEditing(true);
          }}
        >
          Change
        </button>
      </div>
    );
  return (
    <label className={className}>
      Your name
      <input value={value} onChange={(e) => onChange(e.target.value)} maxLength={40} required placeholder="e.g. Jess" autoFocus={autoFocus || editing} />
    </label>
  );
}
