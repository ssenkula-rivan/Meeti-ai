export interface AssistantSource {
  meetingId: string;
  title: string;
  kind: string;
}

export interface AssistantMessageView {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode: 'ai' | 'search' | null;
  sources: AssistantSource[];
  at: number;
  failed?: boolean;
}

export interface RawAssistantMessage {
  id: string;
  role: string;
  content: string;
  mode?: string | null;
  sources?: AssistantSource[] | null;
  created_at?: string | Date;
}

export const MAX_ASSISTANT_INPUT = 2000;

export const ASSISTANT_SUGGESTIONS = [
  'What did we decide in my last meeting?',
  'Which action items are still open?',
  'Summarise this week for me',
  'What questions are still unanswered?',
];

export interface AssistantScope {
  meetingId: string;
  title: string;
}

export function toScope(meetingId?: string | null, title?: string | null): AssistantScope | null {
  const id = String(meetingId || '').trim();
  if (!id || id === 'undefined' || id === 'null') return null;
  return { meetingId: id, title: String(title || '').trim() };
}

export function meetingHref(meetingId: string): string {
  return `/dashboard/meetings/${encodeURIComponent(meetingId)}`;
}

export function toView(message: RawAssistantMessage, index = 0): AssistantMessageView {
  const stamp = message.created_at ? new Date(message.created_at).getTime() : NaN;
  return {
    id: message.id || `local-${index}`,
    role: message.role === 'user' ? 'user' : 'assistant',
    content: String(message.content || ''),
    mode: message.mode === 'ai' || message.mode === 'search' ? message.mode : null,
    sources: Array.isArray(message.sources) ? message.sources.filter((s) => s && s.meetingId) : [],
    at: Number.isFinite(stamp) ? stamp : Date.now() + index,
  };
}

export function threadFrom(messages: RawAssistantMessage[]): AssistantMessageView[] {
  return (messages || []).map((message, index) => toView(message, index));
}

export function optimisticTurn(
  thread: AssistantMessageView[],
  content: string,
  now = Date.now()
): AssistantMessageView[] {
  return [
    ...thread,
    { id: `pending-user-${now}`, role: 'user', content, mode: null, sources: [], at: now },
    {
      id: `pending-assistant-${now}`,
      role: 'assistant',
      content: '',
      mode: null,
      sources: [],
      at: now + 1,
    },
  ];
}

function dropPending(thread: AssistantMessageView[], stamp: number): AssistantMessageView[] {
  return thread.filter(
    (message) => message.id !== `pending-user-${stamp}` && message.id !== `pending-assistant-${stamp}`
  );
}

function pendingQuestion(thread: AssistantMessageView[], stamp: number): string {
  return thread.find((message) => message.id === `pending-user-${stamp}`)?.content || '';
}

export function settleTurn(
  thread: AssistantMessageView[],
  stamp: number,
  reply: RawAssistantMessage
): AssistantMessageView[] {
  const settled = toView(
    {
      ...reply,
      id: reply.id || `local-assistant-${stamp}`,
      created_at: reply.created_at || new Date(stamp + 1).toISOString(),
    },
    0
  );

  return [
    ...dropPending(thread, stamp),
    {
      id: `local-user-${stamp}`,
      role: 'user',
      content: pendingQuestion(thread, stamp),
      mode: null,
      sources: [],
      at: stamp,
    },
    settled,
  ];
}

export function failTurn(thread: AssistantMessageView[], stamp: number, copy: string): AssistantMessageView[] {
  return [
    ...dropPending(thread, stamp),
    {
      id: `local-user-${stamp}`,
      role: 'user',
      content: pendingQuestion(thread, stamp),
      mode: null,
      sources: [],
      at: stamp,
    },
    {
      id: `local-error-${stamp}`,
      role: 'assistant',
      content: copy,
      mode: null,
      sources: [],
      at: stamp + 1,
      failed: true,
    },
  ];
}

export function mergeIncoming(
  thread: AssistantMessageView[],
  incoming: AssistantMessageView[]
): AssistantMessageView[] {
  const seen = new Set(thread.map((message) => message.id));
  const fresh = incoming.filter((message) => !seen.has(message.id));
  return [...thread, ...fresh].sort((a, b) => a.at - b.at);
}

export function assistantCopy(error: unknown): string {
  const status = (error as { response?: { status?: number; data?: { error?: string } } })?.response?.status;
  const serverMessage = (error as { response?: { data?: { error?: string } } })?.response?.data?.error?.trim();

  if (status === 401) return 'Your session expired. Sign in again to keep chatting with Meeti.';
  if (status === 402) return serverMessage || 'Your AI allowance for this month is used up. Your notes stay available.';
  if (status === 403) return 'That meeting is not part of your workspace, so Meeti cannot answer from it.';
  if (status === 404) return 'That meeting is no longer here.';
  if (status === 429) return 'You are asking faster than Meeti can answer. Give it a moment, then try again.';
  if (status && status >= 500) return 'Meeti could not get an answer just now. Try again in a moment.';
  if (status === 400) return serverMessage || 'Meeti could not send that question. Try wording it differently.';
  return 'Meeti could not reach the assistant just now. Check your connection and try again.';
}

export function canSend(content: string, pending: boolean): boolean {
  if (pending) return false;
  const trimmed = content.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_ASSISTANT_INPUT;
}

export function timeLabel(at: number, locale?: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(locale || undefined, { hour: 'numeric', minute: '2-digit' });
}

export function modeLabel(mode: 'ai' | 'search' | null, sourceCount?: number): string {
  if (mode === 'search') return sourceCount ? 'from your meeting notes' : '';
  if (mode === 'ai') return 'AI answer';
  return '';
}

export interface RenderLine {
  text: string;
  bullet: boolean;
}

const BULLET = /^[\u2022\-*\u00b7\u25aa]+\s+/;
const HEADING = /^#{1,6}\s+/;

export function toRenderLines(content: string, maxLines = 40): RenderLine[] {
  return String(content || '')
    .split('\n')
    .map((line) => line.trim().replace(HEADING, '').replace(/\*\*/g, ''))
    .map((line) => {
      const bullet = BULLET.test(line);
      return { text: bullet ? line.replace(BULLET, '') : line, bullet };
    })
    .filter((line) => line.text.length > 0)
    .slice(0, maxLines);
}

export function sourceLabel(source: AssistantSource): string {
  return String(source.title || '').trim() || 'Untitled meeting';
}
