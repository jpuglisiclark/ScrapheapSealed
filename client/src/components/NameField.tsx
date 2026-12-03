import { useMe } from '../me.tsx';

/**
 * "Your name" input. When signed in, your name comes from your account (chosen once,
 * on first sign-in) and can't be changed, so this just says who you're playing as.
 */
export function NameField({ value, onChange, autoFocus, className }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; className?: string }) {
  const { me } = useMe();
  if (me?.displayName)
    return (
      <div className={`signed-in-as ${className ?? ''}`}>
        <span className="muted">Playing as</span> <b>{me.displayName}</b>
      </div>
    );
  return (
    <label className={className}>
      Your name
      <input value={value} onChange={(e) => onChange(e.target.value)} maxLength={40} required placeholder="e.g. Jess" autoFocus={autoFocus} />
    </label>
  );
}
