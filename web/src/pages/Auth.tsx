import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth, useCountries, useLogin, useRegister } from '../lib/api';
import { useDocumentTitle } from '../lib/hooks';
import { flag } from '../lib/format';

/** Only allow redirects within this site. */
const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/vote');

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const isLogin = mode === 'login';
  useDocumentTitle(isLogin ? 'Sign in' : 'Create an account');
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const auth = useAuth();
  const countries = useCountries();
  const login = useLogin();
  const register = useRegister();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [country, setCountry] = useState(params.get('country') ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  const pending = login.isPending || register.isPending;
  const error = localError ?? (isLogin ? login.error : register.error)?.message ?? null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (isLogin) {
      login.mutate({ username, password }, { onSuccess: () => navigate(next) });
      return;
    }
    if (password !== confirm) { setLocalError('The two passwords don’t match'); return; }
    register.mutate({ username, password, country: country || undefined }, { onSuccess: () => navigate(next) });
  };

  if (auth.data?.user) {
    return (
      <div className="page auth-page">
        <div className="panel auth-card">
          <h1>You&rsquo;re signed in</h1>
          <p className="muted">Signed in as <b>{auth.data.user.username}</b>.</p>
          <Link to="/vote" className="btn btn--primary">Go to your vote</Link>
        </div>
      </div>
    );
  }

  const sorted = [...(countries.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const other = isLogin ? '/register' : '/login';
  return (
    <div className="page auth-page">
      <form className="panel auth-card" onSubmit={submit} noValidate>
        <h1>{isLogin ? 'Sign in' : 'Create an account'}</h1>
        <p className="muted">
          {isLogin
            ? 'Sign in to say who you support and record how you voted.'
            : 'Everything on this site is free to read. An account lets you say who you support in your country and keep a record of how you voted.'}
        </p>

        <label className="field">
          <span>Username</span>
          <input
            name="username" autoComplete="username" required minLength={3} maxLength={32} value={username}
            onChange={(e) => setUsername(e.target.value)} autoFocus
          />
          {!isLogin && <small className="faint">3–32 letters, digits, dots, dashes or underscores. Shown to no one else.</small>}
        </label>
        <label className="field">
          <span>Password</span>
          <input
            name="password" type="password" autoComplete={isLogin ? 'current-password' : 'new-password'} required minLength={isLogin ? 1 : 8}
            value={password} onChange={(e) => setPassword(e.target.value)}
          />
          {!isLogin && <small className="faint">At least 8 characters.</small>}
        </label>
        {!isLogin && (
          <>
            <label className="field">
              <span>Repeat password</span>
              <input name="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </label>
            <label className="field">
              <span>Country you vote in</span>
              <select className="select" value={country} onChange={(e) => setCountry(e.target.value)}>
                <option value="">Choose later</option>
                {sorted.map((c) => <option key={c.iso3} value={c.iso3}>{flag(c.iso2)} {c.name}</option>)}
              </select>
            </label>
          </>
        )}

        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" className="btn btn--primary" disabled={pending || !username || !password}>
          {pending ? 'Please wait…' : isLogin ? 'Sign in' : 'Create account'}
        </button>
        <p className="muted auth-card__switch">
          {isLogin ? 'No account yet?' : 'Already registered?'}{' '}
          <Link to={`${other}?next=${encodeURIComponent(next)}`}>{isLogin ? 'Create one' : 'Sign in'}</Link>
        </p>
      </form>
    </div>
  );
}
