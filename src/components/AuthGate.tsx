import { useState, type FormEvent } from 'react';
import { Lock, ArrowRight, ShieldCheck } from 'lucide-react';
import type { AuthStatusResponse } from '../../shared/types.ts';
import { api, setMemoryAuthToken } from '../lib/api.ts';

interface AuthGateProps {
  authStatus: AuthStatusResponse;
  onAuthenticated: () => void;
}

export function AuthGate({ authStatus, onAuthenticated }: AuthGateProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isSetup = authStatus.setupRequired;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (isSetup && passcode !== confirmPasscode) {
      setError('Passcodes do not match.');
      return;
    }
    if (isSetup && passcode.trim().length < 8) {
      setError('Choose a passcode with at least 8 characters.');
      return;
    }
    setSubmitting(true);
    try {
      const res = isSetup ? await api.setupAdmin(passcode) : await api.login(passcode);
      setMemoryAuthToken(res.sessionToken);
      setPasscode('');
      setConfirmPasscode('');
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-md p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-9 h-9 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Lock className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900 leading-tight">
              Perchance MCP Bridge
            </h1>
            <p className="text-xs text-slate-500">WaifApp Remote Control Console</p>
          </div>
        </div>

        <h2 className="text-base font-medium text-slate-900 mb-1">
          {isSetup ? 'Claim Admin Passcode' : 'Sign in to Bridge Console'}
        </h2>
        <p className="text-sm text-slate-600 mb-6 leading-relaxed">
          {isSetup
            ? 'No MCP_AUTH_TOKEN is set. Set a local admin passcode (8+ characters) to lock this instance and mint API keys for ChatGPT.'
            : authStatus.envTokenConfigured
              ? 'Enter your MCP_AUTH_TOKEN (or claimed passcode) to open the console. Sessions persist via an HttpOnly cookie.'
              : 'Enter your admin passcode to manage WaifApp settings, inspect experiments, and mint MCP API keys.'}
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="bridge-passcode"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              {isSetup ? 'New admin passcode' : 'Passcode or MCP token'}
            </label>
            <input
              id="bridge-passcode"
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              placeholder={isSetup ? 'Minimum 8 characters' : 'Enter passcode or token'}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              required
            />
          </div>

          {isSetup && (
            <div>
              <label
                htmlFor="bridge-passcode-confirm"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Confirm passcode
              </label>
              <input
                id="bridge-passcode-confirm"
                type="password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                autoComplete="new-password"
                placeholder="Re-enter passcode"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                required
              />
            </div>
          )}

          {error && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-10 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-medium rounded-md flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>{submitting ? 'Verifying...' : isSetup ? 'Claim & Open Console' : 'Sign In'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-200 flex items-start gap-2.5 text-xs text-slate-500 leading-relaxed">
          <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
          <span>
            Passcodes are hashed with scrypt and never stored in plain text. Browser sessions use a secure HttpOnly cookie and never touch localStorage.
          </span>
        </div>
      </div>
    </div>
  );
}
