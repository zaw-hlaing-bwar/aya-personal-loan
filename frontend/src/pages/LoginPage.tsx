import { FormEvent, useState } from 'react';
import { useAuth } from '../lib/auth';
import { errorText } from '../lib/api';
import { Alert } from '../components/ui';
import { LangSwitch, useT } from '../lib/i18n';
import logo from '../assets/aya-logo.png';

export function LoginPage() {
  const { login } = useAuth();
  const t = useT();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="login" onSubmit={submit}>
        <div className="login-brand">
          <span className="brand-mark"><img src={logo} alt="AYA Bank" /></span>
          <LangSwitch />
        </div>
        <h1>{t('Personal Loan LOS')}</h1>
        <p className="muted" style={{ marginTop: 0 }}>{t('Sign in to continue')}</p>
        <Alert>{error}</Alert>
        <div className="grid">
          <label className="field">
            {t('Username')}
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" />
          </label>
          <label className="field">
            {t('Password')}
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </label>
          <button className="primary" disabled={busy || !username || !password}>
            {busy ? t('Signing in…') : t('Sign in')}
          </button>
        </div>
      </form>
    </div>
  );
}
