'use client';

import Link from 'next/link';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { assistantApi } from '@/lib/api';
import {
  ASSISTANT_SUGGESTIONS,
  MAX_ASSISTANT_INPUT,
  assistantCopy,
  canSend,
  failTurn,
  meetingHref,
  modeLabel,
  optimisticTurn,
  settleTurn,
  sourceLabel,
  threadFrom,
  timeLabel,
  toRenderLines,
  toScope,
  type AssistantMessageView,
  type AssistantScope,
} from '@/lib/assistant';

interface AssistantContextValue {
  open: boolean;
  pending: boolean;
  thread: AssistantMessageView[];
  scope: AssistantScope | null;
  input: string;
  setInput: (value: string) => void;
  notice: string;
  inputRef: React.RefObject<HTMLTextAreaElement>;
  openPanel: (question?: string) => void;
  askAbout: (scope: AssistantScope) => void;
  clearScope: () => void;
  close: () => void;
  send: (question?: string) => void;
  reset: () => void;
}

const AssistantContext = createContext<AssistantContextValue | null>(null);

export function useAssistant(): AssistantContextValue {
  const value = useContext(AssistantContext);
  if (!value) throw new Error('useAssistant needs AssistantProvider');
  return value;
}

const SparkleIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.8 4.7L18.5 9l-4.7 1.8L12 15l-1.8-4.2L5.5 9l4.7-1.3z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg>
);
const CloseIcon = ({ className = 'h-4 w-4' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
);
const SendIcon = ({ className = 'h-4 w-4' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12l16-8-6 8 6 8z" /></svg>
);
const TrashIcon = ({ className = 'h-3.5 w-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" /></svg>
);

export function AssistantProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [thread, setThread] = useState<AssistantMessageView[]>([]);
  const [input, setInput] = useState('');
  const [notice, setNotice] = useState('');
  const [scope, setScope] = useState<AssistantScope | null>(null);
  const loaded = useRef(false);
  const queued = useRef('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const close = useCallback(() => setOpen(false), []);

  const setInputAndClearNotice = useCallback((value: string) => {
    setInput(value);
    if (value.trim()) setNotice('');
  }, []);

  const openPanel = useCallback((question?: string) => {
    const text = typeof question === 'string' ? question.trim() : '';
    if (text) {
      setInputAndClearNotice(text);
      queued.current = text;
    }
    setOpen(true);
  }, [setInputAndClearNotice]);

  const askAbout = useCallback((next: AssistantScope) => {
    setScope(toScope(next?.meetingId, next?.title));
    setOpen(true);
  }, []);

  const clearScope = useCallback(() => setScope(null), []);

  const send = useCallback(
    async (question?: string) => {
      const content = (typeof question === 'string' ? question : input).trim();
      if (pending) return;

      if (!content) {
        setNotice('Ask something first.');
        return;
      }
      if (!canSend(content, false)) {
        setNotice(`Keep your question under ${MAX_ASSISTANT_INPUT} characters.`);
        return;
      }

      const stamp = Date.now();
      setNotice('');
      setInput('');
      setThread((current) => optimisticTurn(current, content, stamp));
      setPending(true);

      try {
        const res = await assistantApi.ask(content, scope?.meetingId);
        const reply = res.data?.assistant;
        setThread((current) =>
          reply ? settleTurn(current, stamp, reply) : failTurn(current, stamp, assistantCopy({ response: { status: 500 } }))
        );
      } catch (error) {
        setThread((current) => failTurn(current, stamp, assistantCopy(error)));
      } finally {
        setPending(false);
        inputRef.current?.focus();
      }
    },
    [input, pending, scope]
  );

  const reset = useCallback(async () => {
    const previous = thread;
    setThread([]);
    setNotice('');
    try {
      await assistantApi.clear();
    } catch (error) {
      setThread(previous);
      setNotice(assistantCopy(error));
    }
  }, [thread]);

  useEffect(() => {
    if (!open || loaded.current) return;
    loaded.current = true;

    let cancelled = false;
    assistantApi
      .thread()
      .then((res) => {
        if (!cancelled) setThread(threadFrom(res.data?.messages || []));
      })
      .catch(() => {
        loaded.current = false;
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    const focus = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(focus);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !queued.current) return;
    const text = queued.current;
    queued.current = '';
    void send(text);
  }, [open, send]);

  return (
    <AssistantContext.Provider
      value={{
        open,
        pending,
        thread,
        scope,
        input,
        setInput: setInputAndClearNotice,
        notice,
        inputRef,
        openPanel,
        askAbout,
        clearScope,
        close,
        send: (question) => void send(question),
        reset: () => void reset(),
      }}
    >
      {children}
    </AssistantContext.Provider>
  );
}

export function AssistantLauncher() {
  const { open, openPanel } = useAssistant();
  if (open) return null;

  return (
    <button
      type="button"
      onClick={() => openPanel()}
      aria-label="Ask Meeti about your meetings"
      className="fixed bottom-6 right-6 z-30 inline-flex h-12 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-glow transition hover:opacity-90"
    >
      <SparkleIcon />
      Ask Meeti
    </button>
  );
}

export function AssistantPanel() {
  const { open, pending, thread, scope, input, setInput, notice, inputRef, close, send, reset, clearScope } = useAssistant();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [thread, pending, open]);

  if (!open) return null;

  const remaining = MAX_ASSISTANT_INPUT - input.trim().length;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" aria-hidden="true" onClick={close} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Meeti assistant"
        className="fixed right-0 top-0 z-50 flex h-full w-full max-w-md flex-col border-l border-border bg-card shadow-panel"
      >
        <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <SparkleIcon />
              </span>
              <h2 className="truncate text-sm font-semibold text-foreground">Meeti assistant</h2>
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">Answers from your own meeting notes, with the source attached.</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {thread.length > 0 ? (
              <button
                type="button"
                onClick={reset}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-muted-foreground transition hover:bg-surface-soft hover:text-foreground"
              >
                <TrashIcon /> Clear
              </button>
            ) : null}
            <button
              type="button"
              onClick={close}
              aria-label="Close the assistant"
              className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-surface-soft hover:text-foreground"
            >
              <CloseIcon />
            </button>
          </div>
        </header>

        {scope ? (
          <div className="flex items-center gap-2 border-b border-border bg-surface-soft px-5 py-2.5 text-xs">
            <span className="shrink-0 text-muted-foreground">Answering from</span>
            <Link href={meetingHref(scope.meetingId)} className="truncate font-semibold text-primary hover:opacity-80">
              {scope.title || 'this meeting'}
            </Link>
            <button
              type="button"
              onClick={clearScope}
              className="ml-auto inline-flex shrink-0 items-center gap-1 font-semibold text-muted-foreground hover:text-foreground"
            >
              All meetings <CloseIcon className="h-3 w-3" />
            </button>
          </div>
        ) : null}

        <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {thread.length === 0 ? (
            <div className="rounded-2xl border border-border bg-surface-soft p-4">
              <p className="text-sm font-semibold text-foreground">What happened in your meetings?</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Meeti reads your summaries, decisions, action items and open questions, then links the meeting every answer came from.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {ASSISTANT_SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    disabled={pending}
                    onClick={() => send(suggestion)}
                    className="rounded-full border border-border bg-card px-3 py-1.5 text-left text-xs font-medium text-foreground transition hover:border-primary/40 hover:text-primary disabled:opacity-50"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            thread.map((turn) => (
              <Turn key={turn.id} turn={turn} waiting={pending && turn.role === 'assistant' && turn.content.length === 0} />
            ))
          )}
        </div>

        <form onSubmit={(event) => { event.preventDefault(); send(); }} className="border-t border-border px-5 py-4">
          {notice ? <p className="mb-2 text-xs font-medium text-destructive">{notice}</p> : null}
          <div className="flex items-end gap-2 rounded-2xl border border-border bg-surface-soft px-3 py-2 focus-within:border-primary/40 focus-within:bg-card">
            <textarea
              ref={inputRef}
              value={input}
              rows={2}
              maxLength={MAX_ASSISTANT_INPUT}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
              }}
              placeholder="Ask about your meetings..."
              className="max-h-32 min-h-[2.5rem] flex-1 resize-none bg-transparent py-1 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <button
              type="submit"
              disabled={pending}
              aria-label="Send your question"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {pending ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary-foreground/40 border-t-primary-foreground" />
              ) : (
                <SendIcon />
              )}
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
            <span>Enter to send, Shift+Enter for a new line.</span>
            {remaining < 200 ? <span className="shrink-0">{remaining} characters left</span> : null}
          </div>
        </form>
      </aside>
    </>
  );
}

function Turn({ turn, waiting }: { turn: AssistantMessageView; waiting: boolean }) {
  if (turn.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-3.5 py-2.5 text-sm leading-relaxed text-primary-foreground">
          {turn.content}
        </div>
      </div>
    );
  }

  const lines = toRenderLines(turn.content);

  return (
    <div className="flex flex-col gap-2">
      <div
        className={`max-w-[92%] rounded-2xl rounded-bl-md px-3.5 py-2.5 text-sm leading-relaxed ${
          turn.failed ? 'border border-destructive/30 bg-destructive/5 text-destructive' : 'bg-surface-soft text-foreground'
        }`}
      >
        {waiting ? (
          <span className="flex items-center gap-1 py-1">
            <Dot delay="0ms" />
            <Dot delay="140ms" />
            <Dot delay="280ms" />
          </span>
        ) : (
          <div className="space-y-1.5">
            {lines.map((line, index) =>
              line.bullet ? (
                <p key={index} className="flex gap-2">
                  <span className="mt-[0.45rem] h-1 w-1 shrink-0 rounded-full bg-muted-foreground" />
                  <span className="break-words">{line.text}</span>
                </p>
              ) : (
                <p key={index} className="break-words">
                  {line.text}
                </p>
              )
            )}
          </div>
        )}
      </div>

      {!waiting && turn.sources.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">From</span>
          {turn.sources.map((source, index) => (
            <Link
              key={`${source.meetingId}-${index}`}
              href={meetingHref(source.meetingId)}
              className="max-w-[14rem] truncate rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground transition hover:border-primary/40 hover:text-primary"
            >
              {sourceLabel(source)}
            </Link>
          ))}
        </div>
      ) : null}

      {!waiting && (turn.mode || turn.at) ? (
        <p className="text-[11px] text-muted-foreground">
          {[modeLabel(turn.mode, turn.sources.length), timeLabel(turn.at)].filter(Boolean).join(' · ')}
        </p>
      ) : null}
    </div>
  );
}

function Dot({ delay }: { delay: string }) {
  return <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground" style={{ animationDelay: delay }} />;
}
