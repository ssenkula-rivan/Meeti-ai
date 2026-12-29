'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { authApi, oauthApi, type Profile, type VerificationState, getAuthToken, clearAuthToken} from '@/lib/api';
import { Icon, useDashboardProfile } from '@/components/dashboard';
import {
  UNAVAILABLE_COPY,
  canSubmitDelete,
  codeIssueMessage,
  deleteFailureMessage,
  deleteMethod,
  normalizeDeleteCode,
  resendLabel,
} from '@/lib/account-deletion';
import { beginGoogleRedirect, connectFailureMessage, GOOGLE_NOTICE_COPY, readGoogleNotice } from '@/lib/google-connect';
import { capabilityRows, type CapabilityRow } from '@/lib/google-sync';
import { OUTPUT_LANGUAGES, withSelected } from '@/lib/languages';
import { resetDocumentLanguage, setDocumentLanguage } from '@/lib/document-language';


const DATE_FORMATS = ['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY'];

export default function SettingsPage() {
  const router = useRouter();
  const account = useDashboardProfile();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteState, setDeleteState] = useState<VerificationState | null>(null);
  const [deleteCode, setDeleteCode] = useState('');
  const [deleteHint, setDeleteHint] = useState('');
  const [deleteCooldown, setDeleteCooldown] = useState(0);
  const [sendingCode, setSendingCode] = useState(false);
  const [googleStatus, setGoogleStatus] = useState<any>(null);
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [pendingCapability, setPendingCapability] = useState('');
  const [formData, setFormData] = useState({
    fullName: '',
    country: '',
    timezone: '',
    preferredLanguage: 'en',
    outputLanguage: 'en',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: '24h',
  });

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      router.push('/login');
      return;
    }
    loadProfile();
    loadGoogleStatus();
    loadDeleteState();
  }, []);

  useEffect(() => {
    if (deleteCooldown <= 0) return;
    const timer = setTimeout(() => setDeleteCooldown((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [deleteCooldown]);

  const loadProfile = async () => {
    try {
      const response = await authApi.getProfile();
      const profileData = response.data.profile;
      setProfile(profileData);
      setFormData({
        fullName: profileData.full_name || '',
        country: profileData.country || '',
        timezone: profileData.timezone || '',
        preferredLanguage: profileData.preferred_language || 'en',
        outputLanguage: profileData.output_language || 'en',
        dateFormat: profileData.date_format || 'YYYY-MM-DD',
        timeFormat: profileData.time_format || '24h',
      });
    } catch (error: any) {
      console.error('Failed to load profile:', error);
      if (error?.response?.status === 401) {
        clearAuthToken();
        router.push('/login');
      }
    } finally {
      setLoading(false);
    }
  };

  const loadGoogleStatus = async () => {
    try {
      setLoadingGoogle(true);
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000'}/integrations/google/status`, {
        headers: { Authorization: `Bearer ${getAuthToken()}` },
      });
      if (response.ok) {
        setGoogleStatus(await response.json());
      }
    } catch (error) {
      console.error('Failed to load Google status:', error);
    } finally {
      setLoadingGoogle(false);
    }
  };

  const loadDeleteState = async () => {
    try {
      const response = await authApi.verificationState();
      setDeleteState(response.data);
    } catch (error) {
      console.error('Failed to load the deletion confirmation method:', error);
    }
  };

  const handleSendDeleteCode = async () => {
    setSendingCode(true);
    setDeleteError('');
    try {
      const response = await authApi.requestDeleteCode();
      setDeleteHint(codeIssueMessage({ status: 200, destination: response.data.destination }));
      setDeleteCooldown(response.data.resend_after_seconds || 60);
    } catch (error: any) {
      const status = error?.response?.status;
      setDeleteHint('');
      setDeleteError(codeIssueMessage({ status, message: error?.response?.data?.error }));
      if (status === 429) {
        setDeleteCooldown(Number(error?.response?.data?.retry_after_seconds) || 60);
      }
    } finally {
      setSendingCode(false);
    }
  };

  const handleConnectGoogle = async (scopes: 'basic' | 'full') => {
    try {
      const message = await beginGoogleRedirect(scopes, { flow: 'connect', returnTo: '/dashboard/settings' });
      if (message) setMessage({ tone: 'error', text: message });
    } catch (error) {
      console.error('Failed to get Google OAuth URL:', error);
      setMessage({ tone: 'error', text: connectFailureMessage(error) });
    }
  };

  const handleDisconnectGoogle = async (confirmText = 'Disconnect Google from Meeti and turn off every sync?') => {
    if (!window.confirm(confirmText)) return;
    try {
      const response = await oauthApi.disconnectGoogle();
      setGoogleStatus(null);
      setMessage({
        tone: 'info',
        text: response?.data?.revoked
          ? 'Google disconnected and Meeti access was revoked at Google.'
          : 'Google disconnected in Meeti. Google was unreachable, so revoke Meeti in your Google account permissions too.',
      });
      loadGoogleStatus();
    } catch (error) {
      console.error('Failed to disconnect Google:', error);
      setMessage({ tone: 'error', text: 'Meeti could not disconnect Google. Try again.' });
    }
  };

  const handleToggleCapability = async (row: CapabilityRow) => {
    if (row.plan.action === 'disconnect') {
      await handleDisconnectGoogle(row.plan.confirmText);
      return;
    }
    if (row.plan.confirmText && !window.confirm(row.plan.confirmText)) return;
    setPendingCapability(row.key);
    try {
      const notice = await beginGoogleRedirect(row.plan.scopes, { flow: 'connect', returnTo: '/dashboard/settings' });
      if (notice) setMessage({ tone: 'error', text: notice });
    } catch (error) {
      console.error('Failed to start Google consent:', error);
      setMessage({ tone: 'error', text: connectFailureMessage(error) });
    } finally {
      setPendingCapability('');
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const notice = readGoogleNotice(window.location.search);
    if (!notice) return;
    loadGoogleStatus();
    setMessage({ tone: notice === 'connected' ? 'info' : 'error', text: GOOGLE_NOTICE_COPY[notice] });
  }, []);

  const interfaceOptions = withSelected(OUTPUT_LANGUAGES, formData.preferredLanguage);
  const notesOptions = withSelected(OUTPUT_LANGUAGES, formData.outputLanguage);
  const googleRows = capabilityRows(googleStatus);
  const googleOn = googleRows.filter((row) => row.enabled);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const apiData: any = {};
      if (formData.fullName) apiData.full_name = formData.fullName;
      if (formData.country) apiData.country = formData.country;
      if (formData.timezone) apiData.timezone = formData.timezone;
      if (formData.preferredLanguage) apiData.preferred_language = formData.preferredLanguage;
      if (formData.outputLanguage) apiData.output_language = formData.outputLanguage;
      if (formData.dateFormat) apiData.date_format = formData.dateFormat;
      if (formData.timeFormat) apiData.time_format = formData.timeFormat;

      await authApi.updateProfile(apiData);
      if (apiData.preferred_language) {
        setDocumentLanguage(apiData.preferred_language);
      }
      setMessage({ tone: 'info', text: 'Your profile has been saved.' });
      await loadProfile();
    } catch (error) {
      setMessage({ tone: 'error', text: 'We couldn’t save your profile. Please try again.' });
      console.error('Profile update error:', error);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const method = deleteMethod(deleteState);
    if (!canSubmitDelete({ method, deleting, password: deletePassword, code: deleteCode })) {
      return;
    }
    if (!window.confirm('This permanently deletes your account, all meetings, recordings and notes. This cannot be undone. Continue?')) {
      return;
    }
    setDeleting(true);
    setDeleteError('');
    try {
      await authApi.deleteAccount(method === 'password' ? { password: deletePassword } : { code: deleteCode });
      clearAuthToken();
      resetDocumentLanguage();
      router.replace('/');
    } catch (error: any) {
      setDeleteError(
        deleteFailureMessage({
          method,
          status: error?.response?.status,
          message: error?.response?.data?.error,
        }),
      );
      console.error('Account deletion failed:', error);
    } finally {
      setDeleting(false);
    }
  };

  const inputCls =
    'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-100 dark:border-white/10 dark:bg-slate-900 dark:text-white';
  const labelCls = 'mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200';
  const hintCls = 'mt-1 text-xs text-slate-400';

  if (loading) {
    return (
      <main className="flex flex-1 items-center justify-center py-24">
        <div className="text-sm font-medium text-slate-400">Loading your settings…</div>
      </main>
    );
  }

  const email = account?.user?.email || '';
  const confirmMethod = deleteMethod(deleteState);

  return (
    <main className="flex-1 px-6 py-8">
      <div>
        <div className="text-sm font-semibold uppercase tracking-wider text-violet-600 dark:text-violet-300">
          Account &amp; preferences
        </div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Your profile, your preferences
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Manage your personal details and the way Meeti feels for you. These settings apply only to your account.
        </p>
      </div>

      {message && (
        <div
          className={`mt-6 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            message.tone === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/20 dark:bg-rose-500/10 dark:text-rose-300'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300'
          }`}
        >
          <Icon.Check className="h-4 w-4 shrink-0" />
          <span>{message.text}</span>
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-slate-900">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">Personal details</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Your name and email appear on the notes you share.</p>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="fullName" className={labelCls}>Full name</label>
                <input
                  id="fullName"
                  type="text"
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="email" className={labelCls}>Email</label>
                <input id="email" type="email" value={email} readOnly disabled className={`${inputCls} cursor-not-allowed bg-slate-50 text-slate-500 dark:bg-white/5 dark:text-slate-400`} />
                <p className={hintCls}>Your sign-in email can’t be changed here.</p>
              </div>
              <div>
                <label htmlFor="country" className={labelCls}>Country or region</label>
                <input
                  id="country"
                  type="text"
                  value={formData.country}
                  onChange={(e) => setFormData({ ...formData, country: e.target.value })}
                  placeholder="e.g. Uganda"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="timezone" className={labelCls}>Timezone</label>
                <input
                  id="timezone"
                  type="text"
                  value={formData.timezone}
                  onChange={(e) => setFormData({ ...formData, timezone: e.target.value })}
                  placeholder="e.g. Africa/Kampala"
                  className={inputCls}
                />
              </div>
            </div>

            <div className="mt-6 border-t border-slate-100 pt-6 dark:border-white/10">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Language &amp; regional preferences</h3>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">The notes language is the default for newly generated notes.</p>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="preferredLanguage" className={labelCls}>Interface language</label>
                  <select
                    id="preferredLanguage"
                    value={formData.preferredLanguage}
                    onChange={(e) => setFormData({ ...formData, preferredLanguage: e.target.value })}
                    className={inputCls}
                  >
                    {interfaceOptions.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                  </select>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    Announces your language to browsers and screen readers. Translated buttons and menus are not shipped yet.
                  </p>
                </div>
                <div>
                  <label htmlFor="outputLanguage" className={labelCls}>Preferred notes language</label>
                  <select
                    id="outputLanguage"
                    value={formData.outputLanguage}
                    onChange={(e) => setFormData({ ...formData, outputLanguage: e.target.value })}
                    className={inputCls}
                  >
                    {notesOptions.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="dateFormat" className={labelCls}>Date format</label>
                  <select
                    id="dateFormat"
                    value={formData.dateFormat}
                    onChange={(e) => setFormData({ ...formData, dateFormat: e.target.value })}
                    className={inputCls}
                  >
                    {DATE_FORMATS.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="timeFormat" className={labelCls}>Time format</label>
                  <select
                    id="timeFormat"
                    value={formData.timeFormat}
                    onChange={(e) => setFormData({ ...formData, timeFormat: e.target.value })}
                    className={inputCls}
                  >
                    <option value="24h">24-hour (14:30)</option>
                    <option value="12h">12-hour (2:30 PM)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-3 border-t border-slate-100 pt-6 dark:border-white/10">
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-700 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save profile'}
              </button>
            </div>
          </form>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-slate-900">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">Connected accounts</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Turn on only what you use — Drive, Gmail or Calendar. Anything left off can still be synced by hand inside Meeti.
            </p>

            <div className="mt-4">
              {loadingGoogle ? (
                <div className="flex items-center gap-3 rounded-xl border border-slate-200 p-4 dark:border-white/10">
                  <div className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-violet-600 border-t-transparent" />
                  <span className="text-sm text-slate-500 dark:text-slate-400">Checking Google connection…</span>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 p-4 dark:border-white/10">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-lg font-bold text-violet-600 dark:bg-violet-500/10 dark:text-violet-300">G</span>
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          {googleStatus?.connected ? 'Google account connected' : 'Google account not connected'}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {googleStatus?.connected
                            ? `${googleOn.length} of ${googleRows.length} services turned on`
                            : 'Pick only what you need, or turn everything on at once.'}
                        </p>
                      </div>
                    </div>
                    {googleStatus?.connected ? (
                      <button onClick={() => handleDisconnectGoogle()} className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-50 dark:border-rose-500/20 dark:hover:bg-rose-500/10">
                        Disconnect
                      </button>
                    ) : null}
                  </div>
                  <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 dark:border-white/10">
                    {googleRows.map((row) => (
                      <div key={row.key}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                            <span className={`h-2 w-2 rounded-full ${row.enabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-white/20'}`} />
                            {row.label}
                          </span>
                          <button
                            onClick={() => handleToggleCapability(row)}
                            disabled={Boolean(pendingCapability)}
                            className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                              row.enabled
                                ? 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5'
                                : 'border-violet-200 text-violet-700 hover:bg-violet-50 dark:border-violet-500/20 dark:text-violet-300 dark:hover:bg-violet-500/10'
                            }`}
                          >
                            {pendingCapability === row.key ? 'Opening Google...' : row.plan.label}
                          </button>
                        </div>
                        <p className="mt-0.5 pl-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                          {pendingCapability === row.key ? row.plan.note : row.enabled ? row.blurb : row.manualHint}
                        </p>
                      </div>
                    ))}
                  </div>
                  {googleOn.length < googleRows.length ? (
                    <p className="mt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      Anything still off can be synced by hand: open a meeting to download DOCX or PDF, draft the recap in your own mail app, or grab an .ics file.
                    </p>
                  ) : null}
                  {!googleStatus?.connected ? (
                    <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row dark:border-white/10">
                      <button onClick={() => handleConnectGoogle('full')} className="rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-violet-700">
                        Turn on everything
                      </button>
                      <button onClick={() => handleConnectGoogle('basic')} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5">
                        Profile only
                      </button>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-rose-200 bg-white p-6 dark:border-rose-500/20 dark:bg-slate-900">
            <h2 className="text-lg font-bold text-rose-600 dark:text-rose-400">Delete account</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Permanently deletes your account and all associated data — meetings, recordings, transcripts and notes. This cannot be undone.
            </p>
            <form onSubmit={handleDeleteAccount} className="mt-4 space-y-4">
              {deleteError && <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{deleteError}</div>}
              {confirmMethod === 'unavailable' ? (
                <p className="max-w-xl text-sm text-slate-600 dark:text-slate-300">{UNAVAILABLE_COPY}</p>
              ) : confirmMethod === 'pending' ? (
                <p className={hintCls}>Checking how you can confirm this…</p>
              ) : confirmMethod === 'code' ? (
                <>
                  <div className="max-w-sm">
                    <label htmlFor="deleteCode" className={labelCls}>Confirmation code</label>
                    <input
                      id="deleteCode"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={deleteCode}
                      onChange={(e) => setDeleteCode(normalizeDeleteCode(e.target.value))}
                      placeholder="6-digit code"
                      className={inputCls}
                    />
                    <p className={hintCls}>
                      {deleteHint ||
                        (deleteState?.email_masked
                          ? `We will email a code to ${deleteState.email_masked}.`
                          : 'We will email a code to the address on your account.')}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleSendDeleteCode}
                      disabled={sendingCode || deleteCooldown > 0}
                      className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5"
                    >
                      {sendingCode ? 'Sending…' : resendLabel(deleteCooldown)}
                    </button>
                    <button
                      type="submit"
                      disabled={!canSubmitDelete({ method: 'code', deleting, code: deleteCode })}
                      className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                    >
                      {deleting ? 'Deleting…' : 'Delete my account'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="max-w-sm">
                    <label htmlFor="deletePassword" className={labelCls}>Confirm your password</label>
                    <input
                      id="deletePassword"
                      type="password"
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      autoComplete="current-password"
                      placeholder="Your current password"
                      className={inputCls}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!canSubmitDelete({ method: 'password', deleting, password: deletePassword })}
                    className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                  >
                    {deleting ? 'Deleting…' : 'Delete my account'}
                  </button>
                </>
              )}
            </form>
          </section>
        </div>

        <aside className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-slate-900">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Your account</h2>
            <div className="mt-4 flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-violet-100 text-base font-bold text-violet-700 dark:bg-violet-500/20 dark:text-violet-300">
                {(formData.fullName || email || 'M').trim().charAt(0).toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="truncate font-semibold text-slate-900 dark:text-white">{formData.fullName || '—'}</p>
                <p className="truncate text-sm text-slate-500 dark:text-slate-400">{email}</p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-slate-900">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Manage</h2>
            <div className="mt-3 space-y-3">
              <RailLink href="/dashboard/billing" title="Billing & plan" desc="View usage and manage your subscription." />
              <RailLink href="/security" title="Security" desc="How Meeti protects your data." />
              <RailLink href="/privacy" title="Privacy" desc="How your recordings and notes are handled." />
            </div>
          </div>

          <p className="px-1 text-xs text-slate-400">
            Photo, phone number, and multi-factor sign-in aren’t available yet, so they’re intentionally left off this page rather than shown as disabled.
          </p>
        </aside>
      </div>
    </main>
  );
}

function RailLink({ href, title, desc }: { href: string; title: string; desc: string }) {
  return (
    <Link href={href} className="group flex items-start justify-between gap-2">
      <span>
        <span className="block text-sm font-semibold text-slate-900 group-hover:text-violet-600 dark:text-white dark:group-hover:text-violet-300">{title}</span>
        <span className="block text-xs text-slate-500 dark:text-slate-400">{desc}</span>
      </span>
      <Icon.Arrow className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 group-hover:text-violet-600 dark:group-hover:text-violet-300" />
    </Link>
  );
}
