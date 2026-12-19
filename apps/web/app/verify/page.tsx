'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { authApi, clearAuthToken, getAuthToken, type VerificationState } from '@/lib/api';
import { Icon } from '@/components/dashboard';
import { ThemeToggle } from '@/components/theme';
import { LogoMark } from '@/components/logo';

const CODE_LENGTH = 6;

const svg = {
  fill: 'none',
  viewBox: '0 0 24 24',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

const MailIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3.5 7 8.5 6 8.5-6" />
    <path d="m15 17 2.5 2.5L21 16" />
  </svg>
);

const PhoneIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
    <path d="M11 18.5h2" />
  </svg>
);

const InfoIcon = ({ className = 'h-4 w-4' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5" />
    <path d="M12 8h.01" />
  </svg>
);

const CheckCircle = ({ className = 'h-4 w-4' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <circle cx="12" cy="12" r="9" />
    <path d="m8.5 12.5 2.5 2.5 4.5-5" />
  </svg>
);

const ExternalIcon = ({ className = 'h-3.5 w-3.5' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <path d="M7 17 17 7" />
    <path d="M9 7h8v8" />
  </svg>
);

type Notice = { tone: 'error' | 'info' | 'success'; text: string };

const emptyBoxes = () => Array.from({ length: CODE_LENGTH }, () => '');

function clockText(seconds: number) {
  const safe = Math.max(0, seconds);
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function CodeInput({
  boxes,
  onChange,
  disabled,
  groupLabel,
  idPrefix,
}: {
  boxes: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  groupLabel: string;
  idPrefix: string;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  const focusBox = (index: number) => {
    const target = refs.current[Math.min(Math.max(index, 0), CODE_LENGTH - 1)];
    target?.focus();
  };

  const setAt = (index: number, digit: string) => {
    const next = boxes.slice();
    next[index] = digit;
    onChange(next);
    return next;
  };

  return (
    <div className="flex gap-2.5" role="group" aria-label={groupLabel}>
      {boxes.map((digit, index) => (
        <input
          key={index}
          id={`${idPrefix}-${index}`}
          ref={(node) => {
            refs.current[index] = node;
          }}
          value={digit}
          disabled={disabled}
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          aria-label={`${groupLabel} digit ${index + 1}`}
          maxLength={CODE_LENGTH}
          placeholder="–"
          onChange={(event) => {
            const digits = event.target.value.replace(/\D/g, '');
            if (!digits) {
              setAt(index, '');
              return;
            }
            const next = boxes.slice();
            for (let i = 0; i < digits.length && index + i < CODE_LENGTH; i += 1) {
              next[index + i] = digits[i];
            }
            onChange(next);
            focusBox(index + digits.length);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && !boxes[index] && index > 0) {
              event.preventDefault();
              setAt(index - 1, '');
              focusBox(index - 1);
            }
            if (event.key === 'ArrowLeft' && index > 0) focusBox(index - 1);
            if (event.key === 'ArrowRight' && index < CODE_LENGTH - 1) focusBox(index + 1);
          }}
          className="h-16 w-full min-w-0 rounded-xl border border-border bg-card text-center text-2xl font-semibold text-foreground outline-none transition placeholder:text-muted-foreground/50 focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
        />
      ))}
    </div>
  );
}

function Notice({ notice }: { notice: Notice }) {
  const tones: Record<Notice['tone'], string> = {
    error:
      'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300',
    info: 'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-200',
    success:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200',
  };
  return <div className={`rounded-lg border px-4 py-3 text-sm ${tones[notice.tone]}`}>{notice.text}</div>;
}

export default function VerifyPage() {
  const router = useRouter();
  const [state, setState] = useState<VerificationState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [emailBoxes, setEmailBoxes] = useState(emptyBoxes);
  const [phoneBoxes, setPhoneBoxes] = useState(emptyBoxes);
  const [emailNotice, setEmailNotice] = useState<Notice | null>(null);
  const [phoneNotice, setPhoneNotice] = useState<Notice | null>(null);
  const [emailTimer, setEmailTimer] = useState(0);
  const [phoneTimer, setPhoneTimer] = useState(0);
  const [busy, setBusy] = useState<'email' | 'phone' | 'change-email' | 'change-phone' | null>(null);
  const [emailDraft, setEmailDraft] = useState('');
  const [phoneDraft, setPhoneDraft] = useState('');
  const [editingEmail, setEditingEmail] = useState(false);
  const [editingPhone, setEditingPhone] = useState(false);
  const [emailDevCode, setEmailDevCode] = useState('');
  const [phoneDevCode, setPhoneDevCode] = useState('');

  useEffect(() => {
    if (!getAuthToken()) {
      router.replace('/login');
      return;
    }
    let cancelled = false;
    authApi
      .verificationState()
      .then((res) => {
        if (cancelled) return;
        setState(res.data);
        setPhoneDraft(res.data.phone || '');
        const handoff = sessionStorage.getItem('meeti.dev.email_code');
        if (handoff) {
          setEmailDevCode(handoff);
          sessionStorage.removeItem('meeti.dev.email_code');
        }
        if (!res.data.email_verified && res.data.delivery.email) void requestEmailCode(true);
        if (!res.data.phone_verified && res.data.phone && res.data.delivery.sms) void requestPhoneCode(res.data.phone, true);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.response?.status === 401) {
          clearAuthToken();
          router.replace('/login');
          return;
        }
        setLoadError(
          err?.response?.status
            ? 'Meeti is having trouble right now, so your verification status could not be loaded.'
            : 'Could not reach Meeti. Check your connection and try again.'
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (emailTimer === 0 && phoneTimer === 0) return;
    const id = setInterval(() => {
      setEmailTimer((value) => Math.max(0, value - 1));
      setPhoneTimer((value) => Math.max(0, value - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [emailTimer, phoneTimer]);

  const failureNotice = (err: any): Notice => {
    const data = err?.response?.data;
    const status = err?.response?.status;
    if (data?.retry_after_seconds) return { tone: 'info', text: data.error || 'A code was just sent.' };
    if (status && status < 500 && data?.error) return { tone: 'error', text: String(data.error) };
    if (status) return { tone: 'error', text: 'Meeti is having trouble right now. Nothing was changed.' };
    return { tone: 'error', text: 'Could not reach Meeti. Check your connection and try again.' };
  };

  async function requestEmailCode(silent = false) {
    setBusy('email');
    if (!silent) setEmailNotice(null);
    try {
      const res = await authApi.sendEmailCode();
      setEmailTimer(res.data.resend_after_seconds);
      setEmailDevCode(res.data.dev_code || '');
      setEmailNotice({
        tone: 'info',
        text: `Code sent to ${res.data.destination}. It expires in 10 minutes.`,
      });
    } catch (err: any) {
      const data = err?.response?.data;
      if (data?.retry_after_seconds) {
        setEmailTimer(data.retry_after_seconds);
        setEmailNotice({ tone: 'info', text: data.error || 'A code was just sent.' });
      } else {
        setEmailNotice(failureNotice(err));
      }
    } finally {
      setBusy(null);
    }
  }

  async function requestPhoneCode(phone?: string, silent = false) {
    setBusy('phone');
    if (!silent) setPhoneNotice(null);
    try {
      const res = await authApi.sendPhoneCode(phone);
      setPhoneTimer(res.data.resend_after_seconds);
      setPhoneDevCode(res.data.dev_code || '');
      setPhoneNotice({ tone: 'info', text: `Code sent to ${res.data.destination}. It expires in 10 minutes.` });
    } catch (err: any) {
      const data = err?.response?.data;
      if (data?.retry_after_seconds) {
        setPhoneTimer(data.retry_after_seconds);
        setPhoneNotice({ tone: 'info', text: data.error || 'A code was just sent.' });
      } else {
        setPhoneNotice(failureNotice(err));
      }
    } finally {
      setBusy(null);
    }
  }

  const confirmEmail = async (event: React.FormEvent) => {
    event.preventDefault();
    const code = emailBoxes.join('');
    if (code.length !== CODE_LENGTH) {
      setEmailNotice({ tone: 'error', text: 'Enter the 6-digit code you received.' });
      return;
    }
    setBusy('email');
    setEmailNotice(null);
    try {
      await authApi.confirmEmailCode(code);
      setState((prev) => (prev ? { ...prev, email_verified: true } : prev));
      setEmailDevCode('');
      setEmailNotice({ tone: 'success', text: 'Email verified. You can continue to your workspace.' });
    } catch (err: any) {
      setEmailNotice(failureNotice(err));
      if (err?.response?.status === 429) setEmailBoxes(emptyBoxes());
    } finally {
      setBusy(null);
    }
  };

  const confirmPhone = async (event: React.FormEvent) => {
    event.preventDefault();
    const code = phoneBoxes.join('');
    if (code.length !== CODE_LENGTH) {
      setPhoneNotice({ tone: 'error', text: 'Enter the 6-digit code you received.' });
      return;
    }
    setBusy('phone');
    setPhoneNotice(null);
    try {
      await authApi.confirmPhoneCode(code);
      setState((prev) => (prev ? { ...prev, phone_verified: true } : prev));
      setPhoneNotice({ tone: 'success', text: 'Phone number verified.' });
    } catch (err: any) {
      setPhoneNotice(failureNotice(err));
      if (err?.response?.status === 429) setPhoneBoxes(emptyBoxes());
    } finally {
      setBusy(null);
    }
  };

  const saveEmail = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy('change-email');
    setEmailNotice(null);
    try {
      const res = await authApi.changeEmail(emailDraft);
      setState((prev) =>
        prev
          ? {
              ...prev,
              email: res.data.email,
              email_masked: res.data.email_masked,
              email_verified: false,
            }
          : prev
      );
      setEmailBoxes(emptyBoxes());
      setEmailEditing(false);
      setEmailDevCode(res.data.dev_code || '');
      setEmailTimer(res.data.resend_after_seconds || 0);
      setEmailNotice({
        tone: res.data.code_sent ? 'info' : 'error',
        text: res.data.code_sent
          ? `New code sent to ${res.data.email_masked}.`
          : 'Email saved. Request a new code to verify it.',
      });
    } catch (err: any) {
      setEmailNotice(failureNotice(err));
    } finally {
      setBusy(null);
    }
  };

  const setEmailEditing = (open: boolean) => {
    setEditingEmail(open);
    if (open) setEmailDraft(state?.email || '');
  };

  const verified = Boolean(state?.email_verified);
  const phoneVerified = Boolean(state?.phone_verified);
  const fieldCls =
    'block w-full rounded-xl border border-border bg-card px-3.5 py-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20';

  const focusPhone = () => {
    document.getElementById('verify-phone-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('phone-code-0')?.focus({ preventScroll: true });
  };

  const focusEmail = () => {
    document.getElementById('verify-email-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('email-code-0')?.focus({ preventScroll: true });
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card px-6 py-5 lg:px-10">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark className="h-9 w-9" />
          <span className="text-xl font-bold tracking-tight">Meeti</span>
        </Link>
        <div className="flex items-center gap-4">
          <ThemeToggle />
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:opacity-80"
          >
            <Icon.Arrow className="h-4 w-4 rotate-180" /> Back to log in
          </Link>
        </div>
      </header>

      <main className="flex-1 px-6 py-12 lg:px-10">
        <div className="mx-auto max-w-6xl">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">Verify your account</p>
            <h1 className="mt-4 text-4xl font-bold tracking-tight sm:text-5xl">One code. One step closer.</h1>
            <p className="mt-4 text-lg text-muted-foreground">
              Confirm it’s you with email verification or a phone OTP. Choose the method you can access to
              continue securely.
            </p>
          </div>

          {loadError && (
            <div className="mx-auto mt-8 max-w-2xl">
              <Notice notice={{ tone: 'error', text: loadError }} />
            </div>
          )}

          {!state && !loadError && (
            <div className="mt-16 text-center text-sm text-muted-foreground">Loading your verification status…</div>
          )}

          {state && (
            <div className="mt-12 grid gap-6 lg:grid-cols-2">
              <section
                id="verify-email-card"
                className="rounded-2xl border border-border bg-card p-6 shadow-card sm:p-8"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <MailIcon />
                    </span>
                    <div>
                      <h2 className="text-xl font-bold tracking-tight">Verify your email</h2>
                      <p className="text-sm text-muted-foreground">{state.email_masked}</p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-primary">Email code</span>
                </div>

                <p className="mt-6 text-sm leading-relaxed text-muted-foreground">
                  We sent a 6-digit code to your email. Enter it below to verify your address and continue.
                </p>

                {verified ? (
                  <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-4 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    <span className="flex items-center gap-2 font-semibold">
                      <CheckCircle /> Email verified
                    </span>
                    <p className="mt-1.5 text-emerald-700/80 dark:text-emerald-200/80">
                      {state.email_masked} is confirmed.
                    </p>
                  </div>
                ) : (
                  <>
                    <form onSubmit={confirmEmail} className="mt-6">
                      <p className="mb-2 text-sm font-semibold">Verification code</p>
                      <CodeInput
                        boxes={emailBoxes}
                        onChange={setEmailBoxes}
                        disabled={busy === 'email'}
                        groupLabel="Email verification code"
                        idPrefix="email-code"
                      />

                      <div className="mt-3 flex items-center justify-between gap-4 text-sm">
                        <span className="text-muted-foreground">
                          {emailTimer > 0 ? `Resend code in ${clockText(emailTimer)}` : 'Code expired?'}
                        </span>
                        <button
                          type="button"
                          onClick={() => (editingEmail ? setEmailEditing(false) : setEmailEditing(true))}
                          className="font-semibold text-primary hover:opacity-80"
                        >
                          Change email
                        </button>
                      </div>

                      {editingEmail && (
                        <div className="mt-4 rounded-xl border border-border bg-surface-soft p-4">
                          <label htmlFor="new-email" className="mb-1.5 block text-sm font-semibold">
                            New email address
                          </label>
                          <div className="flex gap-2">
                            <input
                              id="new-email"
                              type="email"
                              value={emailDraft}
                              onChange={(event) => setEmailDraft(event.target.value)}
                              className={fieldCls}
                              placeholder="you@studio.design"
                            />
                            <button
                              type="button"
                              onClick={saveEmail}
                              disabled={busy === 'change-email' || !emailDraft.includes('@')}
                              className="whitespace-nowrap rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-60"
                            >
                              {busy === 'change-email' ? 'Saving…' : 'Save'}
                            </button>
                          </div>
                          <p className="mt-2 text-xs text-muted-foreground">
                            Your address is not verified yet, so you can still correct it.
                          </p>
                        </div>
                      )}

                      <div className="mt-4 flex gap-2.5">
                        <button
                          type="button"
                          onClick={() => requestEmailCode()}
                          disabled={busy !== null || emailTimer > 0 || !state.delivery.email}
                          className="flex-1 rounded-xl border border-border px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-surface-soft disabled:opacity-50"
                        >
                          {busy === 'email' ? 'Sending…' : 'Resend code'}
                        </button>
                        <button
                          type="submit"
                          disabled={busy === 'email'}
                          className="flex flex-[2] items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground shadow-card transition hover:opacity-90 disabled:opacity-60"
                        >
                          <Icon.Arrow className="h-4 w-4" /> Verify email and continue
                        </button>
                      </div>
                    </form>

                    <div className="mt-4 space-y-3">
                      {emailDevCode && (
                        <Notice
                          notice={{ tone: 'info', text: `This server echoes codes for testing: ${emailDevCode}` }}
                        />
                      )}
                      {emailNotice && <Notice notice={emailNotice} />}
                      {!state.delivery.email && (
                        <Notice
                          notice={{
                            tone: 'error',
                            text: 'Email delivery is not configured on this server, so codes cannot be sent yet.',
                          }}
                        />
                      )}
                    </div>
                  </>
                )}

                <div className="mt-6 rounded-xl bg-primary/5 p-4">
                  <p className="flex items-center gap-2 text-sm font-semibold text-primary">
                    <InfoIcon /> Can’t find the email?
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    Check spam or junk, and confirm the email address. If your code is incorrect or expired, wait
                    for the timer and request a new code.
                  </p>
                  <button
                    type="button"
                    onClick={focusPhone}
                    className="mt-1.5 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:opacity-80"
                  >
                    Use phone OTP instead <Icon.Arrow className="h-4 w-4" />
                  </button>
                </div>

                <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
                  Use the most recent code. Changing your email sends a new code to the updated address.
                </p>
              </section>

              <section
                id="verify-phone-card"
                className="rounded-2xl border border-border bg-card p-6 shadow-card sm:p-8"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <PhoneIcon />
                    </span>
                    <div>
                      <h2 className="text-xl font-bold tracking-tight">Verify your phone</h2>
                      <p className="text-sm text-muted-foreground">{state.phone_masked || '+ • • •'}</p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-primary">SMS code</span>
                </div>

                <p className="mt-6 text-sm leading-relaxed text-muted-foreground">
                  Enter the 6-digit one-time code sent to your mobile number. Never share this code with anyone.
                </p>

                {phoneVerified ? (
                  <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-4 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    <span className="flex items-center gap-2 font-semibold">
                      <CheckCircle /> Phone verified
                    </span>
                    <p className="mt-1.5 text-emerald-700/80 dark:text-emerald-200/80">
                      {state.phone_masked} is confirmed.
                    </p>
                  </div>
                ) : (
                  <>
                    <form onSubmit={confirmPhone} className="mt-6">
                      <p className="mb-2 text-sm font-semibold">One-time code</p>
                      <CodeInput
                        boxes={phoneBoxes}
                        onChange={setPhoneBoxes}
                        disabled={busy === 'phone'}
                        groupLabel="Phone one-time code"
                        idPrefix="phone-code"
                      />

                      <div className="mt-3 flex items-center justify-between gap-4 text-sm">
                        <span className="text-muted-foreground">
                          {phoneTimer > 0 ? `Resend code in ${clockText(phoneTimer)}` : 'Code expired?'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingPhone((value) => !value)}
                          className="font-semibold text-primary hover:opacity-80"
                        >
                          Change phone number
                        </button>
                      </div>

                      {editingPhone && (
                        <div className="mt-4 rounded-xl border border-border bg-surface-soft p-4">
                          <label htmlFor="new-phone" className="mb-1.5 block text-sm font-semibold">
                            Phone number with country code
                          </label>
                          <input
                            id="new-phone"
                            type="tel"
                            value={phoneDraft}
                            onChange={(event) => setPhoneDraft(event.target.value)}
                            className={fieldCls}
                            placeholder="+256700000000"
                          />
                        </div>
                      )}

                      <div className="mt-4 flex gap-2.5">
                        <button
                          type="button"
                          onClick={() => requestPhoneCode(editingPhone ? phoneDraft : undefined)}
                          disabled={busy !== null || (phoneTimer > 0 && !editingPhone) || !state.delivery.sms}
                          className="flex-1 rounded-xl border border-border px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-surface-soft disabled:opacity-50"
                        >
                          {busy === 'phone' ? 'Sending…' : 'Send code'}
                        </button>
                        <button
                          type="submit"
                          disabled={busy === 'phone'}
                          className="flex flex-[2] items-center justify-center gap-2 rounded-xl border border-border px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-surface-soft disabled:opacity-60"
                        >
                          <Icon.Arrow className="h-4 w-4" /> Verify phone and continue
                        </button>
                      </div>
                    </form>

                    <div className="mt-4 space-y-3">
                      {phoneDevCode && (
                        <Notice
                          notice={{ tone: 'info', text: `This server echoes codes for testing: ${phoneDevCode}` }}
                        />
                      )}
                      {phoneNotice && <Notice notice={phoneNotice} />}
                      {!state.delivery.sms && (
                        <Notice
                          notice={{
                            tone: 'error',
                            text: 'SMS delivery is not configured on this server, so text codes cannot be sent yet.',
                          }}
                        />
                      )}
                    </div>
                  </>
                )}

                <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-500/10">
                  <p className="flex items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-300">
                    <InfoIcon /> Code incorrect or expired?
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-amber-700/90 dark:text-amber-200/80">
                    Check the number and country code. Wait for the resend timer, request a new SMS code and enter
                    the latest one. Standard message rates may apply.
                  </p>
                  <button
                    type="button"
                    onClick={focusEmail}
                    className="mt-1.5 inline-flex items-center gap-1 text-sm font-semibold text-amber-700 hover:opacity-80 dark:text-amber-300"
                  >
                    Use email instead <Icon.Arrow className="h-4 w-4" />
                  </button>
                </div>

                <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
                  Phone details stay masked here. Change the number to enter a different destination.
                </p>
              </section>
            </div>
          )}

          <div className="mt-10 flex flex-wrap items-center justify-center gap-3 text-sm">
            <span className="flex items-center gap-2 text-muted-foreground">
              <Icon.Help className="h-4 w-4" /> Can’t access either destination?
            </span>
            <Link
              href="/dashboard/support"
              className="inline-flex items-center gap-1 font-semibold text-primary hover:opacity-80"
            >
              Contact support for account recovery <ExternalIcon />
            </Link>
            {(verified || phoneVerified) && (
              <Link
                href="/onboarding"
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 font-semibold text-primary-foreground shadow-card transition hover:opacity-90"
              >
                Continue <Icon.Arrow className="h-4 w-4" />
              </Link>
            )}
          </div>
        </div>
      </main>

      <footer className="flex flex-col items-center justify-between gap-3 border-t border-border bg-card px-6 py-5 text-sm text-muted-foreground sm:flex-row lg:px-10">
        <span>© 2026 Meeti</span>
        <div className="flex gap-6">
          <Link href="/privacy" className="hover:text-foreground">
            Privacy policy
          </Link>
          <Link href="/terms" className="hover:text-foreground">
            Terms of service
          </Link>
          <Link href="/dashboard/support" className="hover:text-foreground">
            Help &amp; support
          </Link>
        </div>
      </footer>
    </div>
  );
}
