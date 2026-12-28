'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  meetingsApi,
  actionItemsApi,
  transcriptsApi,
  notesApi,
  integrationsApi,
  slackApi,
  exportsApi,
  type Meeting,
  type ActionItem,
  type MeetingSummary,
  type MeetingDecision,
  type MeetingQuestion,
  type MeetingActivity,
  type TranscriptSegment,
  type Speaker,
} from '@/lib/api';
import { Icon } from '@/components/dashboard';
import { useAssistant } from '@/components/assistant';
import { AUTO_DETECT, TRANSLATION_LANGUAGES, languageLabel, normalizeLanguageCode, suggestTranslationLanguage } from '@/lib/languages';
import { buildGoogleCalendarUrl, downloadIcs } from '@/lib/calendar-link';
import { beginGoogleRedirect, connectFailureMessage, GOOGLE_NOTICE_COPY, readGoogleNotice } from '@/lib/google-connect';
import {
  buildMailDraft,
  exportFailureMessage,
  exportFilename,
  openMailDraft,
  saveBlob,
  togglePlan,
  type GoogleCapability,
} from '@/lib/google-sync';

type TabKey = 'summary' | 'transcript' | 'actions' | 'decisions' | 'questions' | 'risks' | 'followups' | 'files' | 'activity';

const TYPE_LABELS: Record<string, string> = {
  business: 'Business meeting',
  team: 'Team meeting',
  client: 'Client meeting',
  interview: 'Interview',
  standup: 'Standup',
  lecture: 'Class',
  class: 'Class',
  research: 'Research',
  church: 'Church meeting',
  general: 'General',
  personal: 'Personal notes',
};

const PAGE_PASSAGES = 25;

function clock(total?: number) {
  if (total === undefined || total === null || Number.isNaN(total)) return '00:00';
  const mins = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function longClock(total?: number) {
  if (!total) return '';
  const mins = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  return `${mins} min ${secs.toString().padStart(2, '0')} sec`;
}

function initials(name: string) {
  const bits = name.trim().split(/\s+/).filter(Boolean);
  if (!bits.length) return '?';
  if (bits.length === 1) return bits[0].slice(0, 2).toUpperCase();
  return (bits[0][0] + bits[bits.length - 1][0]).toUpperCase();
}

function prettyType(type?: string) {
  if (!type) return 'Meeting';
  return TYPE_LABELS[type] || type.replace(/_/g, ' ');
}

function confidenceTone(value?: number) {
  if (value === undefined || value === null) return null;
  const pct = value > 1 ? Math.round(value) : Math.round(value * 100);
  if (pct >= 90) return { label: `${pct}% · High`, cls: 'text-success' };
  return { label: `${pct}% · Review`, cls: 'text-amber-700' };
}

function firstSentence(text?: string) {
  if (!text) return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  const stop = clean.search(/[.!?](\s|$)/);
  const head = stop > 0 ? clean.slice(0, stop + 1) : clean;
  return head.length > 110 ? `${head.slice(0, 107).trimEnd()}…` : head;
}

type ActivityCategory = 'recording' | 'processing' | 'change' | 'share';

interface ActivityCopy {
  title: string;
  detail: string;
  tag: string;
  category: ActivityCategory;
  icon: keyof typeof Icon;
}

function joinBits(bits: Array<string | false | undefined>) {
  return bits.filter(Boolean).join(' · ');
}

function describeActivity(entry: MeetingActivity): ActivityCopy {
  const meta = (entry.metadata || {}) as Record<string, any>;
  const actor = entry.actor_name && entry.actor_name.trim() ? entry.actor_name.trim() : 'A collaborator';

  switch (entry.action) {
    case 'recording.started':
      return {
        title: `${actor} started the recording`,
        detail: meta.title ? `Capturing "${meta.title}".` : 'Audio capture is on.',
        tag: 'Recording',
        category: 'recording',
        icon: 'PlaySolid',
      };
    case 'recording.uploaded': {
      const size = Number(meta.bytes);
      const sizeLabel = Number.isFinite(size) && size > 0
        ? size >= 1048576
          ? `${(size / 1048576).toFixed(1)} MB`
          : `${Math.max(1, Math.round(size / 1024))} KB`
        : false;
      const bits = joinBits([
        meta.filename ? String(meta.filename) : false,
        sizeLabel,
      ]);
      return {
        title: `${actor} uploaded the recording`,
        detail: bits ? `${bits}. Saved to your workspace.` : 'A recording file was uploaded.',
        tag: 'Recording',
        category: 'recording',
        icon: 'Upload',
      };
    }
    case 'recording.stopped':
      return {
        title: `${actor} ended the recording`,
        detail: meta.duration_seconds ? `${longClock(meta.duration_seconds)} captured.` : 'Recording closed.',
        tag: 'Recording',
        category: 'recording',
        icon: 'Clock',
      };
    case 'meeting.updated':
      return {
        title: `${actor} edited the meeting details`,
        detail: Array.isArray(meta.fields) && meta.fields.length
          ? `Changed ${meta.fields.join(', ').replace(/_/g, ' ')}.`
          : 'Meeting details changed.',
        tag: 'Edit',
        category: 'change',
        icon: 'Sliders',
      };
    case 'processing.queued':
      return {
        title: `${actor} asked for the notes to be rebuilt`,
        detail: 'Queued for transcription and analysis.',
        tag: 'Processing',
        category: 'processing',
        icon: 'List',
      };
    case 'processing.started':
      return {
        title: 'iMeet AI started transcription and analysis',
        detail: 'Speech-to-text and analysis are running. The original recording is preserved.',
        tag: 'Processing',
        category: 'processing',
        icon: 'Sparkles',
      };
    case 'processing.completed': {
      const bits = joinBits([
        meta.passages ? `${meta.passages} transcript passages` : false,
        meta.speakers ? `${meta.speakers} speakers identified` : false,
        meta.decisions ? `${meta.decisions} decisions` : false,
        meta.questions ? `${meta.questions} open questions` : false,
        meta.action_items ? `${meta.action_items} action items` : false,
      ]);
      return {
        title: 'iMeet AI finished processing the recording',
        detail: bits ? `${bits}. Notes ready for review.` : 'Notes ready for review.',
        tag: 'Processing',
        category: 'processing',
        icon: 'Sparkles',
      };
    }
    case 'processing.failed':
      return {
        title: 'iMeet AI could not finish processing',
        detail: meta.reason
          ? `${String(meta.reason).replace(/[.\s]+$/, '')}. Retry from the Summary tab.`
          : 'Retry from the Summary tab.',
        tag: 'Processing',
        category: 'processing',
        icon: 'Help',
      };
    case 'notes.translated':
      return {
        title: `${actor} translated the notes`,
        detail: joinBits([
          meta.target_language ? languageLabel(meta.target_language) : false,
          meta.segments ? `${meta.segments} passages` : false,
        ]) || 'Notes rewritten in the chosen language.',
        tag: 'Edit',
        category: 'change',
        icon: 'Tag',
      };
    case 'recap.sent':
      return {
        title: `${actor} sent the recap`,
        detail: meta.recipients
          ? `${meta.recipients} recipient${meta.recipients === 1 ? '' : 's'} emailed.`
          : 'Recap emailed.',
        tag: 'Share',
        category: 'share',
        icon: 'Share',
      };
    case 'meeting.deleted':
      return {
        title: `${actor} deleted the meeting`,
        detail: meta.title ? `"${meta.title}" removed.` : 'Meeting removed.',
        tag: 'Edit',
        category: 'change',
        icon: 'Trash',
      };
    default:
      return {
        title: `${actor} ${entry.action.replace(/[._]/g, ' ')}`,
        detail: '',
        tag: 'Activity',
        category: 'change',
        icon: 'List',
      };
  }
}

export default function MeetingDetailPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [summary, setSummary] = useState<MeetingSummary | null>(null);
  const [decisions, setDecisions] = useState<MeetingDecision[]>([]);
  const [questions, setQuestions] = useState<MeetingQuestion[]>([]);
  const [questionFilter, setQuestionFilter] = useState<'all' | 'open' | 'answered'>('all');
  const [addingQuestion, setAddingQuestion] = useState(false);
  const [questionDraft, setQuestionDraft] = useState('');
  const [questionContext, setQuestionContext] = useState('');
  const [questionOwner, setQuestionOwner] = useState('');
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [answerDraft, setAnswerDraft] = useState('');
  const [questionError, setQuestionError] = useState('');
  const [activity, setActivity] = useState<MeetingActivity[]>([]);
  const [activityFilter, setActivityFilter] = useState<'all' | ActivityCategory>('all');
  const [risks, setRisks] = useState<any[]>([]);
  const [followUps, setFollowUps] = useState<any[]>([]);
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [participants, setParticipants] = useState<Array<{ id: string; name: string; email?: string }>>([]);
  const [activeTab, setActiveTab] = useState<TabKey>('summary');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const { askAbout } = useAssistant();

  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editType, setEditType] = useState('business');
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [copyNote, setCopyNote] = useState('');
  const [calendarNote, setCalendarNote] = useState('');

  const [selectedLang, setSelectedLang] = useState('sw');
  const [translating, setTranslating] = useState(false);
  const [translated, setTranslated] = useState<any | null>(null);

  const [showEmailModal, setShowEmailModal] = useState(false);
  const [emailRecipients, setEmailRecipients] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailSuccess, setEmailSuccess] = useState(false);
  const [googleStatus, setGoogleStatus] = useState<any>(null);
  const [syncNote, setSyncNote] = useState('');
  const [exporting, setExporting] = useState('');
  const [syncing, setSyncing] = useState('');

  const [showSlackModal, setShowSlackModal] = useState(false);
  const [slackStatus, setSlackStatus] = useState<any>(null);
  const [slackChannels, setSlackChannels] = useState<any[]>([]);
  const [selectedSlackChannel, setSelectedSlackChannel] = useState('');
  const [sendingSlack, setSendingSlack] = useState(false);
  const [slackSuccess, setSlackSuccess] = useState(false);
  const [slackError, setSlackError] = useState('');

  const audioRef = useRef<HTMLAudioElement>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);
  const [followPlayback, setFollowPlayback] = useState(true);

  const [query, setQuery] = useState('');
  const [speakerFilter, setSpeakerFilter] = useState('all');
  const [visible, setVisible] = useState(PAGE_PASSAGES);
  const [renameId, setRenameId] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);

  useEffect(() => {
    load();
    const notice = readGoogleNotice(window.location.search);
    if (notice) {
      setSyncNote(GOOGLE_NOTICE_COPY[notice]);
      setTimeout(() => setSyncNote(''), 9000);
    }
  }, [params.id]);

  const load = async () => {
    try {
      setLoading(true);
      const [meetingRes, summaryRes, decisionsRes, questionsRes, risksRes, followUpsRes, actionsRes, segmentsRes, speakersRes, noteRes, googleRes, slackRes, activityRes] = await Promise.all([
        meetingsApi.get(params.id),
        meetingsApi.getSummary(params.id).catch(() => ({ data: {} })),
        meetingsApi.getDecisions(params.id).catch(() => ({ data: [] })),
        meetingsApi.getQuestions(params.id).catch(() => ({ data: [] })),
        meetingsApi.getRisks(params.id).catch(() => ({ data: [] })),
        meetingsApi.getFollowUps(params.id).catch(() => ({ data: [] })),
        actionItemsApi.getByMeeting(params.id).catch(() => ({ data: [] })),
        transcriptsApi.getSegments(params.id).catch(() => ({ data: [] })),
        transcriptsApi.getSpeakers(params.id).catch(() => ({ data: [] })),
        notesApi.get(params.id).catch(() => ({ data: {} })),
        integrationsApi.getGoogleStatus().catch(() => ({ data: { connected: false } })),
        slackApi.getStatus().catch(() => ({ data: { connected: false } })),
        meetingsApi.getActivity(params.id).catch(() => ({ data: [] })),
      ]);

      setMeeting(meetingRes.data);
      setSelectedLang(suggestTranslationLanguage(meetingRes.data?.output_language));
      setEditTitle(meetingRes.data.title || '');
      setEditType(meetingRes.data.meeting_type || 'business');
      setSummary(summaryRes.data || null);
      setDecisions(decisionsRes.data || []);
      setQuestions(questionsRes.data || []);
      setRisks(risksRes.data || []);
      setFollowUps(followUpsRes.data || []);
      setActionItems(actionsRes.data || []);
      setSegments(segmentsRes.data || []);
      setSpeakers(speakersRes.data || []);
      setParticipants((noteRes.data as any)?.participants || []);
      setActivity(activityRes.data || []);
      setGoogleStatus(googleRes.data);
      setSlackStatus(slackRes.data);
      if ((slackRes.data as any)?.connected) {
        setSelectedSlackChannel((slackRes.data as any).defaultChannelId || '');
        slackApi.listChannels().then((res) => setSlackChannels(res.data || [])).catch(() => null);
      }
      setEmailSubject(`Meeting notes: ${meetingRes.data.title}`);
    } catch {
      setError('Failed to load meeting information');
    } finally {
      setLoading(false);
    }
  };

  const totalDuration = duration || meeting?.duration_seconds || segments[segments.length - 1]?.end_time || 0;

  const speakerKey = (seg: TranscriptSegment) => seg.speaker_id || seg.speaker_label || seg.speaker_name || 'unknown';

  const speakerName = (seg: TranscriptSegment) => {
    const named = seg.speaker_name || seg.speaker_label || 'Speaker';
    const match = speakers.find((s) => s.id === seg.speaker_id || s.speaker_label === seg.speaker_label);
    return match?.display_name || named;
  };

  const transcriptLanguages = useMemo(() => {
    const raw = meeting?.detected_languages?.length
      ? meeting.detected_languages
      : segments.map((seg) => seg.language);
    const seen: string[] = [];
    for (const code of raw) {
      const normalized = normalizeLanguageCode(code);
      if (!normalized || normalized === AUTO_DETECT || seen.includes(normalized)) continue;
      seen.push(normalized);
    }
    return seen;
  }, [meeting, segments]);

  const people = useMemo(() => {
    const map = new Map<string, { key: string; name: string; passages: number; speakerId?: string }>();
    for (const seg of segments) {
      const key = speakerKey(seg);
      const current = map.get(key);
      if (current) current.passages += 1;
      else {
        const match = speakers.find((s) => s.id === seg.speaker_id || s.speaker_label === seg.speaker_label);
        map.set(key, { key, name: speakerName(seg), passages: 1, speakerId: match?.id });
      }
    }
    const list = [...map.values()];
    for (const p of participants) {
      if (!list.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) {
        list.push({ key: `participant-${p.id}`, name: p.name, passages: 0 });
      }
    }
    return list;
  }, [segments, speakers, participants]);

  const filteredSegments = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return segments.filter((seg) => {
      if (speakerFilter !== 'all' && speakerKey(seg) !== speakerFilter) return false;
      if (!needle) return true;
      return seg.text.toLowerCase().includes(needle) || speakerName(seg).toLowerCase().includes(needle);
    });
  }, [segments, query, speakerFilter]);

  const shownSegments = filteredSegments.slice(0, visible);

  const activeSegment = useMemo(() => {
    if (!currentTime) return null;
    return segments.find((seg) => currentTime >= seg.start_time && currentTime < (seg.end_time || seg.start_time + 1)) || null;
  }, [segments, currentTime]);

  useEffect(() => {
    if (!followPlayback || !activeSegment || activeTab !== 'transcript') return;
    const node = rowRefs.current[activeSegment.id || String(activeSegment.segment_index)];
    if (node) node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeSegment, followPlayback, activeTab]);

  const uncertainCount = segments.filter((seg) => {
    const tone = confidenceTone(seg.confidence);
    return tone ? tone.cls !== 'text-success' : false;
  }).length;

  const keyPoints = ((summary as any)?.key_points || []) as string[];
  const sentiment = (summary as any)?.sentiment as string | undefined;

  const jumpTo = (seconds?: number) => {
    if (seconds === undefined || seconds === null) return;
    if (meeting?.audio_url) {
      setActiveTab('transcript');
      const el = audioRef.current;
      if (el) {
        el.currentTime = seconds;
        setCurrentTime(seconds);
        if (!isPlaying) {
          el.play();
          setIsPlaying(true);
        }
      }
      const target = segments.find((seg) => seconds >= seg.start_time && seconds < (seg.end_time || seg.start_time + 1));
      if (target) {
        const index = filteredSegments.findIndex((seg) => seg.id === target.id);
        if (index >= visible) setVisible(Math.ceil((index + 1) / PAGE_PASSAGES) * PAGE_PASSAGES);
      }
    } else {
      setActiveTab('transcript');
    }
  };

  const moments = useMemo(() => {
    const picks: { label: string; at: number }[] = [];
    for (const d of decisions) {
      if (d.source_timestamp !== undefined && d.source_timestamp !== null) picks.push({ label: d.decision, at: d.source_timestamp });
    }
    for (const a of actionItems) {
      if (a.source_timestamp !== undefined && a.source_timestamp !== null) picks.push({ label: a.task, at: a.source_timestamp });
    }
    if (!picks.length) {
      for (const seg of segments) {
        if (seg.text.length > 40) picks.push({ label: seg.text, at: seg.start_time });
        if (picks.length >= 3) break;
      }
    }
    return picks.sort((x, y) => x.at - y.at).slice(0, 4);
  }, [decisions, actionItems, segments]);

  const seek = (seconds: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = seconds;
    setCurrentTime(seconds);
    if (!isPlaying) {
      el.play();
      setIsPlaying(true);
    }
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      el.play();
      setIsPlaying(true);
    }
  };

  const changeRate = (value: number) => {
    setRate(value);
    if (audioRef.current) audioRef.current.playbackRate = value;
  };

  const saveEdit = async () => {
    if (!editTitle.trim()) return;
    try {
      const res = await meetingsApi.update(params.id, { title: editTitle, meeting_type: editType });
      setMeeting(res.data);
      setIsEditing(false);
    } catch {
      setError('Failed to update meeting details');
    }
  };

  const toggleAction = async (item: ActionItem) => {
    const nextStatus = item.status === 'completed' ? 'pending' : 'completed';
    setActionItems((prev) => prev.map((a) => (a.id === item.id ? { ...a, status: nextStatus } : a)));
    try {
      await actionItemsApi.updateStatus(item.id, nextStatus);
    } catch {
      setActionItems((prev) => prev.map((a) => (a.id === item.id ? { ...a, status: item.status } : a)));
    }
  };

  const saveSpeaker = async () => {
    if (!renameId || !renameValue.trim()) return;
    setRenaming(true);
    try {
      await transcriptsApi.updateSpeaker(renameId, renameValue.trim());
      const target = speakers.find((s) => s.id === renameId);
      setSegments((prev) => prev.map((seg) => (target && seg.speaker_label === target.speaker_label ? { ...seg, speaker_name: renameValue.trim() } : seg)));
      setSpeakers((prev) => prev.map((s) => (s.id === renameId ? { ...s, display_name: renameValue.trim() } : s)));
      setRenameId('');
      setRenameValue('');
    } catch {
      setCopyNote('Speaker rename failed');
      setTimeout(() => setCopyNote(''), 2500);
    } finally {
      setRenaming(false);
    }
  };

  const translate = async () => {
    setTranslating(true);
    try {
      const res = await meetingsApi.translate(params.id, selectedLang, { translateSegments: true, translateDecisions: true, translateActionItems: true });
      setTranslated(res.data as any);
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.response?.data?.message;
      setError(msg || 'Translation failed. The AI service is unavailable right now.');
    } finally {
      setTranslating(false);
    }
  };

  const notesText = () => {
    if (!meeting) return '';
    const lines = [`# ${meeting.title}`, `Date: ${new Date(meeting.created_at).toLocaleString()}`, `Status: ${meeting.status}`, ''];
    if (summary?.executive_summary) lines.push('## Executive summary', summary.executive_summary, '');
    if (summary?.summary) lines.push('## Summary', summary.summary, '');
    if (keyPoints.length) lines.push('## Key points', ...keyPoints.map((p) => `- ${p}`), '');
    if (decisions.length) lines.push('## Decisions', ...decisions.map((d) => `- ${d.decision}`), '');
    if (questions.length) lines.push('## Questions', ...questions.map((q) => `- ${q.question} — ${q.answered ? q.answer || 'answered' : q.context || 'open'}${q.owner ? ` (owner: ${q.owner})` : ''}`), '');
    if (actionItems.length) lines.push('## Action items', ...actionItems.map((a) => `- [${a.status === 'completed' ? 'x' : ' '}] ${a.task}${a.assignee ? ` (${a.assignee})` : ''}`), '');
    if (segments.length) lines.push('## Transcript', ...segments.map((s) => `[${clock(s.start_time)}] ${speakerName(s)}: ${s.text}`));
    return lines.join('\n');
  };

  const download = (filename: string, text: string, mime = 'text/plain;charset=utf-8') => {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const slug = (meeting?.title || 'meeting').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'meeting';

  const copyNotes = async () => {
    const text = notesText();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopyNote('Notes copied to clipboard');
    setShowMoreMenu(false);
    setTimeout(() => setCopyNote(''), 2500);
  };

  const calendarInput = () => {
    if (!meeting || typeof window === 'undefined') return null;
    const link = meeting.metadata?.meeting_link || '';
    const agenda = (summary?.executive_summary || summary?.summary || '').trim();
    const notesUrl = `${window.location.origin}/dashboard/meetings/${meeting.id}`;
    return {
      id: meeting.id,
      title: meeting.title,
      details: [agenda, actionItems.length ? `${actionItems.length} action item${actionItems.length === 1 ? '' : 's'} recorded` : '', `Full notes: ${notesUrl}`].filter(Boolean).join('\n\n'),
      location: link || undefined,
      start: meeting.started_at || meeting.created_at,
      end: meeting.ended_at || undefined,
      durationSeconds: meeting.duration_seconds,
      url: link || undefined,
    };
  };

  const flashCalendar = (message: string) => {
    setCalendarNote(message);
    setTimeout(() => setCalendarNote(''), 3000);
  };

  const openCalendar = () => {
    const input = calendarInput();
    setShowMoreMenu(false);
    if (!input) return;
    window.open(buildGoogleCalendarUrl(input), '_blank', 'noopener,noreferrer');
    flashCalendar('Google Calendar opened — press Save to keep the event');
  };

  const saveCalendarFile = () => {
    const input = calendarInput();
    setShowMoreMenu(false);
    if (!input) return;
    flashCalendar(downloadIcs(input, `${slug}.ics`)
      ? 'Calendar file downloaded — import it into any calendar'
      : 'Your browser blocked the download');
  };

  const removeMeeting = async () => {
    setShowMoreMenu(false);
    if (!window.confirm('Delete this meeting and its notes permanently?')) return;
    try {
      await meetingsApi.delete(params.id);
      router.push('/dashboard/meetings');
    } catch {
      setError('Failed to delete meeting');
    }
  };

  const archiveMeeting = async () => {
    setShowMoreMenu(false);
    try {
      const res = await meetingsApi.update(params.id, { status: 'archived' } as Partial<Meeting>);
      setMeeting(res.data);
    } catch {
      setError('Failed to archive meeting');
    }
  };

  const reprocess = async () => {
    setShowMoreMenu(false);
    try {
      await meetingsApi.process(params.id);
      router.push(`/dashboard/meetings/${params.id}/processing`);
    } catch {
      setError('Failed to start processing');
    }
  };

  const sendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const emails = emailRecipients.split(/[\s,;]+/).map((x) => x.trim()).filter((x) => x.includes('@'));
    if (!emails.length) return;
    setSendingEmail(true);
    try {
      await meetingsApi.shareEmail(params.id, { recipients: emails, subject: emailSubject });
      setEmailSuccess(true);
      setTimeout(() => {
        setShowEmailModal(false);
        setEmailSuccess(false);
        setEmailRecipients('');
      }, 1800);
    } catch {
      setError('Failed to send email notes');
    } finally {
      setSendingEmail(false);
    }
  };

  const sendGmail = async () => {
    const emails = emailRecipients.split(/[\s,;]+/).map((x) => x.trim()).filter((x) => x.includes('@'));
    if (!emails.length) return;
    setSendingEmail(true);
    try {
      await integrationsApi.sendGmail(params.id, emails, emailSubject);
      setEmailSuccess(true);
      setTimeout(() => {
        setShowEmailModal(false);
        setEmailSuccess(false);
      }, 1800);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to send via Gmail');
    } finally {
      setSendingEmail(false);
    }
  };

  const sendSlack = async () => {
    setSendingSlack(true);
    setSlackError('');
    try {
      await slackApi.sendMeetingNotes(params.id, selectedSlackChannel || undefined);
      setSlackSuccess(true);
      setTimeout(() => {
        setShowSlackModal(false);
        setSlackSuccess(false);
      }, 1800);
    } catch (err: any) {
      setSlackError(err?.response?.data?.message || 'Failed to send notes to Slack');
    } finally {
      setSendingSlack(false);
    }
  };

  const saveToDrive = async () => {
    setShowShareMenu(false);
    try {
      const res = await integrationsApi.saveToDrive(params.id, 'doc');
      if (res.data.webViewLink) window.open(res.data.webViewLink, '_blank');
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to save to Google Drive');
    }
  };

  const flashSync = (message: string) => {
    setSyncNote(message);
    setTimeout(() => setSyncNote(''), 5000);
  };

  const saveExport = async (format: 'pdf' | 'docx') => {
    setShowExportMenu(false);
    setShowShareMenu(false);
    setExporting(format);
    try {
      const res = format === 'pdf' ? await exportsApi.downloadPDF(params.id) : await exportsApi.downloadDOCX(params.id);
      const filename = exportFilename(meeting?.title, format);
      const saved = saveBlob(res.data, filename, format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      flashSync(saved
        ? `${format.toUpperCase()} saved to your downloads — upload it to Drive or share it yourself`
        : 'Your browser blocked the download. Allow downloads for this site and try again.');
    } catch (err: any) {
      setError(exportFailureMessage(err?.response?.status));
    } finally {
      setExporting('');
    }
  };

  const connectCapability = async (key: GoogleCapability) => {
    const plan = togglePlan(key, googleStatus);
    setShowShareMenu(false);
    setSyncing(key);
    try {
      const message = await beginGoogleRedirect(plan.scopes, { flow: 'connect', returnTo: `/dashboard/meetings/${params.id}` });
      if (message) setError(message);
    } catch (err) {
      setError(connectFailureMessage(err));
    } finally {
      setSyncing('');
    }
  };

  const recapText = () => {
    const notesUrl = typeof window === 'undefined' ? '' : `${window.location.origin}/dashboard/meetings/${params.id}`;
    const agenda = (summary?.executive_summary || summary?.summary || '').trim();
    const lines = [agenda, notesUrl ? `Full notes: ${notesUrl}` : ''];
    if (decisions.length) lines.push(['Decisions', ...decisions.map((d) => `- ${d.decision}`)].join('\n'));
    if (actionItems.length) {
      lines.push(['Action items', ...actionItems.map((a) => `- ${a.task}${a.assignee ? ` (${a.assignee})` : ''}${a.due_date ? ` due ${String(a.due_date).slice(0, 10)}` : ''}`)].join('\n'));
    }
    return lines.filter(Boolean).join('\n\n');
  };

  const openRecapMail = () => {
    const draft = buildMailDraft({
      recipients: emailRecipients || participants.map((p: any) => p.email || p.name).filter(Boolean),
      subject: emailSubject || `Notes: ${meeting?.title || 'meeting'}`,
      body: recapText(),
    });
    if (!draft.to.length) {
      setError('Add at least one recipient email address first.');
      return;
    }
    if (!openMailDraft(draft)) {
      setError('Your browser did not open a mail app. Copy the notes instead.');
      return;
    }
    setShowEmailModal(false);
    flashSync(draft.truncated
      ? 'Recap opened in your mail app, trimmed to fit — copy the rest from Meeti'
      : 'Recap opened in your mail app — press send there');
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center py-24">
        <p className="text-sm font-medium text-muted-foreground">Loading meeting notes…</p>
      </div>
    );
  }

  if (error && !meeting) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 py-24">
        <p className="text-sm font-medium text-destructive">{error}</p>
        <Link href="/dashboard/meetings" className="text-sm font-semibold text-primary hover:underline">Return to meetings</Link>
      </div>
    );
  }

  if (!meeting) return null;

  async function submitAnswer(questionId: string) {
    const draft = answerDraft.trim();
    if (!draft) return;
    setQuestionError('');
    try {
      const res = await meetingsApi.answerQuestion(questionId, draft);
      setQuestions((prev) => prev.map((q) => (q.id === questionId ? { ...q, answered: true, answer: res.data.answer || draft } : q)));
      setAnsweringId(null);
      setAnswerDraft('');
    } catch {
      setQuestionError('Could not save that answer. Check your connection and try again.');
    }
  }

  async function submitQuestion() {
    const text = questionDraft.trim();
    if (!text) return;
    setQuestionError('');
    try {
      const res = await meetingsApi.addQuestion(params.id, {
        question: text,
        context: questionContext.trim() || undefined,
        owner: questionOwner.trim() || undefined,
        sourceTimestamp: meeting?.audio_url && currentTime > 0 ? Math.floor(currentTime) : undefined,
      });
      setQuestions((prev) => [...prev, res.data]);
      setQuestionDraft('');
      setQuestionContext('');
      setQuestionOwner('');
      setAddingQuestion(false);
    } catch {
      setQuestionError('Could not add that question. Check your connection and try again.');
    }
  }

  const openQuestions = questions.filter((q) => !q.answered);
  const answeredQuestions = questions.filter((q) => q.answered);
  const visibleQuestions =
    questionFilter === 'open' ? openQuestions : questionFilter === 'answered' ? answeredQuestions : questions;

  const visibleActivity = activity.filter(
    (entry) => activityFilter === 'all' || describeActivity(entry).category === activityFilter,
  );

  const activityDays: { label: string; entries: MeetingActivity[] }[] = [];
  for (const entry of visibleActivity) {
    const label = new Date(entry.created_at).toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
    const group = activityDays[activityDays.length - 1];
    if (group && group.label === label) group.entries.push(entry);
    else activityDays.push({ label, entries: [entry] });
  }

  const activityChips: { key: 'all' | ActivityCategory; label: string; count: number }[] = [
    { key: 'all', label: 'All activity', count: activity.length },
    { key: 'recording', label: 'Recording', count: activity.filter((e) => describeActivity(e).category === 'recording').length },
    { key: 'processing', label: 'Processing', count: activity.filter((e) => describeActivity(e).category === 'processing').length },
    { key: 'change', label: 'Changes', count: activity.filter((e) => describeActivity(e).category === 'change').length },
    { key: 'share', label: 'Sharing', count: activity.filter((e) => describeActivity(e).category === 'share').length },
  ];

  const recapEvents = activity.filter((entry) => entry.action === 'recap.sent');
  const recappedTo = recapEvents.reduce((sum, entry) => sum + (Number(entry.metadata?.recipients) || 0), 0);

  function exportActivity() {
    const lines = [`# ${meeting?.title || 'Meeting'} · activity`, ''];
    for (const entry of visibleActivity) {
      const copy = describeActivity(entry);
      const when = new Date(entry.created_at).toLocaleString();
      lines.push(`- ${when} · ${copy.title}${copy.detail ? ` — ${copy.detail}` : ''}`);
    }
    download(`${slug}-activity.md`, lines.join('\n'), 'text/markdown;charset=utf-8');
  }

  const tabs: { key: TabKey; label: string; count?: number }[] = [
    { key: 'summary', label: 'Summary', count: summary?.summary || summary?.executive_summary ? 1 : 0 },
    { key: 'transcript', label: 'Transcript', count: segments.length },
    { key: 'actions', label: 'Actions', count: actionItems.length },
    { key: 'decisions', label: 'Decisions', count: decisions.length },
    { key: 'questions', label: 'Questions', count: questions.filter((q) => !q.answered).length },
    { key: 'risks', label: 'Risks', count: risks.length },
    { key: 'followups', label: 'Follow-ups', count: followUps.length },
    { key: 'files', label: 'Files', count: (meeting.audio_url ? 1 : 0) + (segments.length ? 2 : 0) + 2 },
    { key: 'activity', label: 'Activity', count: activity.length },
  ];

  const startedAt = meeting.started_at || meeting.created_at;
  const metaBits = [
    new Date(startedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
    new Date(startedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
    meeting.duration_seconds ? longClock(meeting.duration_seconds) : null,
    prettyType(meeting.meeting_type),
  ].filter(Boolean);

  const openActions = actionItems.filter((a) => a.status !== 'completed');
  const headline = firstSentence(summary?.executive_summary || summary?.summary);

  return (
    <main className="flex-1 px-5 py-7 lg:px-8">
      <div className="mx-auto max-w-[1220px]">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          <span>Meeting detail</span>
          <span className="normal-case tracking-normal">Private by default</span>
        </div>

        <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1">
            {isEditing ? (
              <div className="space-y-3">
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full max-w-xl rounded-xl border border-input bg-card px-3 py-2 text-xl font-bold text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={editType}
                    onChange={(e) => setEditType(e.target.value)}
                    className="rounded-xl border border-input bg-card px-3 py-1.5 text-sm text-foreground focus:outline-none"
                  >
                    {['business', 'team', 'client', 'interview', 'standup', 'lecture', 'research', 'church', 'personal', 'general'].map((t) => (
                      <option key={t} value={t}>{TYPE_LABELS[t] || t}</option>
                    ))}
                  </select>
                  <button onClick={saveEdit} className="rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90">Save</button>
                  <button onClick={() => setIsEditing(false)} className="rounded-xl border border-border px-3.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-surface-soft">Cancel</button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <h1 className="truncate text-[28px] font-bold tracking-tight text-foreground">{meeting.title}</h1>
                <button
                  onClick={() => setIsEditing(true)}
                  className="shrink-0 rounded-lg border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                >
                  Edit
                </button>
              </div>
            )}
            <p className="mt-1.5 text-sm text-muted-foreground">{metaBits.join(' · ')}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className={`inline-flex items-center rounded-md px-2.5 py-0.5 font-semibold ${
                meeting.status === 'completed' ? 'bg-green-100 text-green-700'
                : meeting.status === 'processing' ? 'bg-amber-100 text-amber-700'
                : meeting.status === 'recording' ? 'bg-purple-100 text-purple-700'
                : meeting.status === 'failed' ? 'bg-red-100 text-red-700'
                : meeting.status === 'archived' ? 'bg-gray-100 text-gray-700'
                : 'bg-blue-100 text-blue-700'
              }`}>{meeting.status}</span>
              {transcriptLanguages.length ? (
                <span className="font-medium text-muted-foreground">Audio: {transcriptLanguages.map((l) => languageLabel(l)).join(', ')}</span>
              ) : null}
              {meeting.output_language && meeting.output_language !== 'en' ? (
                <span className="font-medium text-primary">Notes: {languageLabel(meeting.output_language)}</span>
              ) : null}
              {copyNote ? <span className="font-medium text-success">{copyNote}</span> : null}
              {calendarNote ? <span className="font-medium text-success">{calendarNote}</span> : null}
              {syncNote ? <span className="max-w-[280px] truncate font-medium text-success">{syncNote}</span> : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="relative">
              <button
                onClick={() => setShowMoreMenu((v) => !v)}
                aria-label="More actions"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground transition hover:bg-surface-soft hover:text-foreground"
              >
                <Icon.More className="h-[18px] w-[18px]" />
              </button>
              {showMoreMenu ? (
                <div className="absolute right-0 z-30 mt-1.5 w-56 overflow-hidden rounded-xl border border-border bg-card py-1 text-sm shadow-panel">
                  <button onClick={copyNotes} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">{copyNote ? 'Copied' : 'Copy notes as Markdown'}</button>
                  <button onClick={() => { setShowMoreMenu(false); router.push(`/dashboard/meetings/${meeting.id}/record`); }} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">
                    {meeting.status === 'completed' ? 'Record again' : 'Start recording'}
                  </button>
                  <button onClick={reprocess} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">Reprocess recording</button>
                  <button onClick={openCalendar} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">Add to Google Calendar</button>
                  <button onClick={saveCalendarFile} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">Download calendar file (.ics)</button>
                  <button onClick={archiveMeeting} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">Move to archive</button>
                  <button onClick={removeMeeting} className="block w-full px-4 py-2 text-left font-semibold text-destructive hover:bg-surface-soft">Delete permanently</button>
                </div>
              ) : null}
            </div>

            <button
              onClick={() => askAbout({ meetingId: params.id, title: meeting?.title || '' })}
              className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-sm font-semibold text-foreground transition hover:bg-surface-soft"
            >
              <Icon.Sparkles className="h-4 w-4" /> Ask Meeti
            </button>

            <div className="relative">
              <button
                onClick={() => setShowExportMenu((v) => !v)}
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-sm font-semibold text-foreground transition hover:bg-surface-soft"
              >
                <Icon.Download className="h-4 w-4" /> Export
              </button>
              {showExportMenu ? (
                <div className="absolute right-0 z-30 mt-1.5 w-60 overflow-hidden rounded-xl border border-border bg-card py-1 text-sm shadow-panel">
                  <button onClick={() => saveExport('pdf')} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">{exporting === 'pdf' ? 'Preparing PDF…' : 'Download PDF'}</button>
                  <button onClick={() => saveExport('docx')} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">{exporting === 'docx' ? 'Preparing DOCX…' : 'Download DOCX'}</button>
                  <button onClick={() => { setShowExportMenu(false); download(`${slug}.md`, notesText(), 'text/markdown;charset=utf-8'); }} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">Download Markdown</button>
                  <button onClick={() => { setShowExportMenu(false); download(`${slug}-transcript.txt`, segments.map((s) => `[${clock(s.start_time)}] ${speakerName(s)}: ${s.text}`).join('\n')); }} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">Download transcript</button>
                </div>
              ) : null}
            </div>

            <div className="relative">
              <button
                onClick={() => setShowShareMenu((v) => !v)}
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-glow transition hover:bg-primary/90"
              >
                <Icon.Share className="h-4 w-4" /> Share
              </button>
              {showShareMenu ? (
                <div className="absolute right-0 z-30 mt-1.5 w-60 overflow-hidden rounded-xl border border-border bg-card py-1 text-sm shadow-panel">
                  <button onClick={() => { setShowShareMenu(false); setShowEmailModal(true); }} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">Share by email</button>
                  <button
                    onClick={() => { setShowShareMenu(false); if (!slackStatus?.connected) router.push('/dashboard/integrations'); else setShowSlackModal(true); }}
                    className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft"
                  >
                    Share to Slack {!slackStatus?.connected ? <span className="text-xs text-muted-foreground">(connect first)</span> : null}
                  </button>
                  {googleStatus?.canUseDrive ? (
                    <button onClick={saveToDrive} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">Save to Google Drive</button>
                  ) : (
                    <>
                      <button onClick={() => connectCapability('drive')} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">
                        {syncing === 'drive' ? 'Opening Google…' : 'Turn on Google Drive'}
                      </button>
                      <button onClick={() => saveExport('docx')} className="block w-full px-4 py-2 text-left text-foreground hover:bg-surface-soft">
                        {exporting === 'docx' ? 'Preparing DOCX…' : 'Download instead, sync manually'}
                      </button>
                    </>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <section className="overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-card">
            <div className="flex items-center justify-between px-5 pt-4 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-2"><Icon.Video className="h-4 w-4" /> {prettyType(meeting.meeting_type)} · {meeting.title}</span>
              <span className="font-medium">{segments.length ? `${clock(totalDuration)} · ${segments.length} passages` : 'No recording yet'}</span>
            </div>
            <div className="px-5 py-6">
              <div className="rounded-xl border border-border bg-surface-soft p-5 text-foreground">
                <p className="text-[11px] font-bold uppercase tracking-wider text-primary">{prettyType(meeting.meeting_type)} · {new Date(startedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</p>
                {headline ? (
                  <h2 className="mt-2 text-[22px] font-bold leading-snug tracking-tight">{headline}</h2>
                ) : (
                  <h2 className="mt-2 text-[22px] font-bold leading-snug tracking-tight">{meeting.title}</h2>
                )}
                {keyPoints.length ? (
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                    {keyPoints.slice(0, 3).map((p, i) => <span key={i}>{firstSentence(p) || p}</span>)}
                  </div>
                ) : null}
              </div>
            </div>
            {meeting.audio_url ? (
              <div className="flex items-center gap-4 border-t border-border px-5 py-3.5">
                <audio
                  ref={audioRef}
                  src={meeting.audio_url}
                  onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime || 0)}
                  onLoadedMetadata={() => setDuration(audioRef.current?.duration || 0)}
                  onEnded={() => setIsPlaying(false)}
                />
                <button onClick={togglePlay} aria-label={isPlaying ? 'Pause' : 'Play'} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary transition hover:bg-primary/20">
                  {isPlaying ? (
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
                  ) : (
                    <Icon.PlaySolid className="h-4 w-4" />
                  )}
                </button>
                <span className="font-mono text-xs text-muted-foreground">{clock(currentTime)} / {clock(totalDuration)}</span>
                <input
                  type="range"
                  min={0}
                  max={totalDuration || 100}
                  value={currentTime}
                  onChange={(e) => seek(Number(e.target.value))}
                  className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-surface-soft accent-primary"
                />
                <div className="flex items-center gap-1">
                  {[1, 1.25, 1.5, 2].map((value) => (
                    <button
                      key={value}
                      onClick={() => changeRate(value)}
                      className={`rounded px-1.5 py-0.5 font-mono text-xs ${rate === value ? 'bg-primary/10 font-bold text-primary' : 'text-muted-foreground hover:text-foreground'}`}
                    >
                      {value}x
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between border-t border-border px-5 py-3.5 text-xs text-muted-foreground">
                <span>No audio attached to this meeting yet.</span>
                <button onClick={() => router.push(`/dashboard/meetings/${meeting.id}/record`)} className="font-semibold text-primary hover:underline">Record or upload</button>
              </div>
            )}
          </section>

          <aside className="space-y-5">
            <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-bold text-foreground">Participants · {people.length}</h2>
                <span className="rounded-md bg-surface-soft px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">Private recording</span>
              </div>
              {people.length ? (
                <div className="mt-4 flex flex-wrap gap-x-4 gap-y-3">
                  {people.map((p) => (
                    <button
                      key={p.key}
                      onClick={() => {
                        if (p.speakerId) {
                          setRenameId(p.speakerId);
                          setRenameValue(p.name);
                        }
                        setActiveTab('transcript');
                        if (p.passages) setSpeakerFilter(p.key);
                      }}
                      className="w-[68px] text-center"
                    >
                      <span className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">{initials(p.name)}</span>
                      <span className="mt-1.5 block truncate text-[11px] font-medium text-muted-foreground">{p.name}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">No speakers detected yet. Names appear here once the recording is transcribed.</p>
              )}
              <div className="mt-4 flex items-start gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                <Icon.Lock className="mt-px h-4 w-4 shrink-0 text-primary" />
                <span className="flex-1">Only you have access · {participants.length ? `${participants.length} people added` : 'No recap sent'}</span>
                <button onClick={() => setShowEmailModal(true)} className="font-semibold text-primary hover:underline">Manage</button>
              </div>
            </section>
          </aside>
        </div>

        <div className="mt-5 rounded-2xl border border-border bg-card p-2 shadow-card">
          <div className="flex gap-1 overflow-x-auto">
            {tabs.map((t) => (
              <button
                key={t.key}
                onClick={() => setActiveTab(t.key)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                  activeTab === t.key ? 'bg-nav-active text-primary' : 'text-muted-foreground hover:bg-surface-soft hover:text-foreground'
                }`}
              >
                {t.label}
                <span className={`text-xs ${activeTab === t.key ? 'text-primary/70' : 'text-muted-foreground/70'}`}>{t.count}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            {activeTab === 'summary' ? (
              <>
                <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-[17px] font-bold text-foreground">Overview</h2>
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-nav-active px-2.5 py-1 text-[11px] font-semibold text-primary">
                        AI summary · {(summary as any)?.version || 1}
                      </span>
                      <button
                        onClick={() => router.push(`/dashboard/notes/${meeting.id}`)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-surface-soft"
                      >
                        <Icon.Settings className="h-3.5 w-3.5" /> Edit notes
                      </button>
                    </div>
                  </div>
                  <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-foreground/90">
                    {summary?.summary || summary?.executive_summary || (meeting.status === 'processing'
                      ? 'Notes are being generated by the processing worker. This page refreshes once the queue finishes.'
                      : 'No summary yet. Record or upload audio to generate notes for this meeting.')}
                  </p>
                  {sentiment ? (
                    <p className="mt-3 text-xs text-muted-foreground">
                      Overall sentiment: <span className={`font-semibold ${sentiment === 'positive' ? 'text-success' : sentiment === 'negative' ? 'text-destructive' : 'text-foreground'}`}>{sentiment}</span>
                    </p>
                  ) : null}
                  <div className="mt-5 grid gap-3 border-t border-border pt-5 sm:grid-cols-3">
                    {[
                      { value: decisions.length, label: 'Decisions captured' },
                      { value: actionItems.length, label: 'Next steps assigned' },
                      { value: risks.length, label: 'Risks flagged' },
                    ].map((box) => (
                      <div key={box.label} className="rounded-xl bg-surface-soft px-4 py-3.5">
                        <p className="text-2xl font-bold text-primary">{box.value}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{box.label}</p>
                      </div>
                    ))}
                  </div>
                </section>

                {translated ? (
                  <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
                    <div className="flex items-center justify-between">
                      <h2 className="text-[15px] font-bold text-amber-950">Translated notes · {(translated.targetLanguage || '').toUpperCase()}</h2>
                      <button onClick={() => setTranslated(null)} className="text-xs font-semibold text-amber-800 hover:underline">Hide</button>
                    </div>
                    {translated.translatedExecutiveSummary ? <p className="mt-3 text-sm font-medium italic text-amber-950">{translated.translatedExecutiveSummary}</p> : null}
                    {translated.translatedSummary ? <p className="mt-2 whitespace-pre-line text-sm text-amber-950">{translated.translatedSummary}</p> : null}
                  </section>
                ) : null}

                <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-[17px] font-bold text-foreground">Key topics &amp; outcomes</h2>
                    <div className="flex items-center gap-2">
                      <select
                        value={selectedLang}
                        onChange={(e) => setSelectedLang(e.target.value)}
                        className="rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs text-foreground focus:outline-none"
                      >
                        {TRANSLATION_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                      </select>
                      <button onClick={translate} disabled={translating} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-surface-soft disabled:opacity-50">
                        {translating ? 'Translating…' : 'Translate notes'}
                      </button>
                    </div>
                  </div>
                  {keyPoints.length ? (
                    <ul className="mt-4 divide-y divide-border">
                      {keyPoints.map((point, i) => {
                        const match = segments.find((seg) => point.toLowerCase().split(/\W+/).filter((w) => w.length > 4).some((w) => seg.text.toLowerCase().includes(w)));
                        return (
                          <li key={i} className="flex items-start gap-4 py-4">
                            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-primary/40" />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold text-foreground">{firstSentence(point) || point}</p>
                              {point.length > (firstSentence(point) || point).length ? (
                                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{point}</p>
                              ) : null}
                            </div>
                            {match ? (
                              <button onClick={() => jumpTo(match.start_time)} className="shrink-0 text-right">
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                                  <Icon.PlaySolid className="h-3 w-3" /> {clock(match.start_time)} · Source
                                </span>
                                <span className="mt-0.5 block text-[11px] text-muted-foreground">{speakerName(match)}</span>
                              </button>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="mt-4 text-sm text-muted-foreground">No key points extracted yet.</p>
                  )}
                </section>
              </>
            ) : null}

            {activeTab === 'transcript' ? (
              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-[17px] font-bold text-foreground">Transcript</h2>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">{segments.length} passages · {people.filter((p) => p.passages).length} speakers</span>
                    <button
                      onClick={() => download(`${slug}-transcript.txt`, segments.map((s) => `[${clock(s.start_time)}] ${speakerName(s)}: ${s.text}`).join('\n'))}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-surface-soft"
                    >
                      <Icon.Download className="h-3.5 w-3.5" /> Download .txt
                    </button>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[220px] flex-1">
                    <Icon.Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                      value={query}
                      onChange={(e) => { setQuery(e.target.value); setVisible(PAGE_PASSAGES); }}
                      placeholder="Search in transcript"
                      className="w-full rounded-xl border border-input bg-card py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25"
                    />
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-semibold text-foreground">
                    <Icon.Sparkles className="h-3.5 w-3.5 text-primary" /> {transcriptLanguages.length ? transcriptLanguages.map((l) => languageLabel(l)).join(', ') : 'Auto-detect'}
                  </span>
                  <select
                    value={speakerFilter}
                    onChange={(e) => { setSpeakerFilter(e.target.value); setVisible(PAGE_PASSAGES); }}
                    className="rounded-xl border border-input bg-card px-3 py-2 text-xs font-semibold text-foreground focus:outline-none"
                  >
                    <option value="all">All speakers</option>
                    {people.filter((p) => p.passages).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
                  </select>
                </div>

                <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    {filteredSegments.length
                      ? `Showing ${clock(filteredSegments[0].start_time)}–${clock(filteredSegments[Math.min(visible, filteredSegments.length) - 1].end_time)} of ${clock(totalDuration)}`
                      : 'Nothing matches this filter'}
                  </span>
                  <button onClick={() => setFollowPlayback((v) => !v)} className={`inline-flex items-center gap-1 font-semibold ${followPlayback ? 'text-primary' : ''}`}>
                    {followPlayback ? <Icon.Check className="h-3.5 w-3.5" /> : null} Follow playback
                  </button>
                </div>

                <div className="mt-2 divide-y divide-border">
                  {shownSegments.map((seg) => {
                    const key = seg.id || String(seg.segment_index);
                    const tone = confidenceTone(seg.confidence);
                    const isActive = activeSegment?.id === seg.id;
                    return (
                      <div
                        key={key}
                        ref={(node) => { rowRefs.current[key] = node; }}
                        onClick={() => jumpTo(seg.start_time)}
                        className={`cursor-pointer px-2 py-4 transition ${isActive ? 'bg-nav-active' : 'hover:bg-surface-soft'}`}
                      >
                        <div className="flex items-start gap-4">
                          <span className="w-12 shrink-0 pt-0.5 font-mono text-xs text-primary">{clock(seg.start_time)}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold text-foreground">{speakerName(seg)}</span>
                              {speakers.some((s) => s.id === seg.speaker_id || s.speaker_label === seg.speaker_label) ? (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const match = speakers.find((s) => s.id === seg.speaker_id || s.speaker_label === seg.speaker_label);
                                    if (match) { setRenameId(match.id); setRenameValue(match.display_name || speakerName(seg)); }
                                  }}
                                  className="text-muted-foreground transition hover:text-primary"
                                  aria-label="Rename speaker"
                                >
                                  <Icon.Settings className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                              {tone ? <span className={`ml-auto shrink-0 text-[11px] font-semibold ${tone.cls}`}>{tone.label}</span> : null}
                            </div>
                            <p className="mt-1 text-sm leading-relaxed text-foreground/90">{seg.text}</p>
                            {seg.translated_text ? <p className="mt-1.5 text-sm italic leading-relaxed text-muted-foreground">{seg.translated_text}</p> : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {filteredSegments.length > visible ? (
                  <div className="mt-4 flex items-center justify-between border-t border-border pt-4 text-xs text-muted-foreground">
                    <span>Passages 1–{visible} of {filteredSegments.length}</span>
                    <button onClick={() => setVisible((v) => v + PAGE_PASSAGES)} className="rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground transition hover:bg-surface-soft">Show next passages</button>
                  </div>
                ) : filteredSegments.length ? (
                  <p className="mt-4 border-t border-border pt-4 text-xs text-muted-foreground">Passages 1–{filteredSegments.length} of {filteredSegments.length}</p>
                ) : null}
              </section>
            ) : null}

            {activeTab === 'actions' ? (
              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <div className="flex items-center justify-between">
                  <h2 className="text-[17px] font-bold text-foreground">Action items</h2>
                  <Link href="/dashboard/tasks" className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                    Open board <Icon.ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                {actionItems.length ? (
                  <div className="mt-4 space-y-3">
                    {actionItems.map((item) => (
                      <div key={item.id} className="flex items-start gap-3 rounded-xl border border-border p-4 transition hover:border-primary/40">
                        <button
                          onClick={() => toggleAction(item)}
                          aria-label={item.status === 'completed' ? 'Reopen' : 'Complete'}
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${item.status === 'completed' ? 'border-primary bg-primary text-primary-foreground' : 'border-input hover:border-primary'}`}
                        >
                          {item.status === 'completed' ? <Icon.Check className="h-3.5 w-3.5" /> : null}
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className={`text-sm font-semibold ${item.status === 'completed' ? 'text-muted-foreground line-through' : 'text-foreground'}`}>{item.task}</p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            <span>{item.assignee || 'Unassigned'}</span>
                            {item.due_date ? <span>Due {new Date(item.due_date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</span> : null}
                            {item.source_timestamp !== undefined && item.source_timestamp !== null ? (
                              <button onClick={() => jumpTo(item.source_timestamp)} className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                                <Icon.PlaySolid className="h-3 w-3" /> {clock(item.source_timestamp)} · Source
                              </button>
                            ) : null}
                          </div>
                        </div>
                        {item.priority ? (
                          <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${
                            item.priority === 'high' ? 'bg-red-100 text-red-700' : item.priority === 'medium' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-700'
                          }`}>{item.priority}</span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">No action items detected for this meeting.</p>
                )}
              </section>
            ) : null}

            {activeTab === 'decisions' ? (
              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <h2 className="text-[17px] font-bold text-foreground">Decisions</h2>
                {decisions.length ? (
                  <div className="mt-4 space-y-3">
                    {decisions.map((d) => (
                      <div key={d.id} className="rounded-xl border border-border bg-surface-soft p-4">
                        <p className="text-sm font-semibold text-foreground">{d.decision}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          {d.confidence ? <span className="capitalize">{d.confidence} confidence</span> : null}
                          {d.source_timestamp !== undefined && d.source_timestamp !== null ? (
                            <button onClick={() => jumpTo(d.source_timestamp)} className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                              <Icon.PlaySolid className="h-3 w-3" /> {clock(d.source_timestamp)} · Source
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">No decisions recorded for this meeting.</p>
                )}
              </section>
            ) : null}

            {activeTab === 'questions' ? (
              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[17px] font-bold text-foreground">Questions{questions.length ? ` · ${questions.length}` : ''}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">Keep the answers close and the unresolved questions visible.</p>
                  </div>
                  <button
                    onClick={() => { setAddingQuestion((v) => !v); setQuestionError(''); }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    <Icon.Plus className="h-3.5 w-3.5" /> Add question
                  </button>
                </div>

                {questionError ? (
                  <p className="mt-3 text-xs font-semibold text-red-600">{questionError}</p>
                ) : null}

                {addingQuestion ? (
                  <div className="mt-4 space-y-2 rounded-xl border border-border bg-surface-soft p-4">
                    <input
                      value={questionDraft}
                      onChange={(e) => setQuestionDraft(e.target.value)}
                      maxLength={500}
                      placeholder="What still needs an answer?"
                      className="w-full rounded-xl border border-input bg-card px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25"
                    />
                    <input
                      value={questionContext}
                      onChange={(e) => setQuestionContext(e.target.value)}
                      maxLength={2000}
                      placeholder="What is needed to resolve it?"
                      className="w-full rounded-xl border border-input bg-card px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={questionOwner}
                        onChange={(e) => setQuestionOwner(e.target.value)}
                        maxLength={120}
                        placeholder="Owner"
                        className="min-w-[10rem] flex-1 rounded-xl border border-input bg-card px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25"
                      />
                      <button
                        onClick={submitQuestion}
                        disabled={!questionDraft.trim()}
                        className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                      >
                        Save question
                      </button>
                      <button
                        onClick={() => { setAddingQuestion(false); setQuestionDraft(''); setQuestionContext(''); setQuestionOwner(''); }}
                        className="rounded-xl px-3 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground"
                      >
                        Cancel
                      </button>
                    </div>
                    {meeting?.audio_url && currentTime > 0 ? (
                      <p className="text-[11px] text-muted-foreground">Attaches the current playback position ({clock(currentTime)}) as the source.</p>
                    ) : null}
                  </div>
                ) : null}

                {questions.length ? (
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {([
                      { key: 'all', label: 'All', count: questions.length },
                      { key: 'open', label: 'Open', count: openQuestions.length },
                      { key: 'answered', label: 'Answered', count: answeredQuestions.length },
                    ] as const).map((chip) => (
                      <button
                        key={chip.key}
                        onClick={() => setQuestionFilter(chip.key)}
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold ${questionFilter === chip.key ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`}
                      >
                        {chip.label} · {chip.count}
                      </button>
                    ))}
                  </div>
                ) : null}

                {visibleQuestions.length ? (
                  <div className="mt-4 space-y-3">
                    {visibleQuestions.map((q) => (
                      <div key={q.id} className="rounded-xl border border-border bg-surface-soft p-4">
                        <div className="flex items-start justify-between gap-3">
                          <p className="text-sm font-semibold text-foreground">{q.question}</p>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${q.answered ? 'bg-primary/10 text-primary' : 'bg-amber-100 text-amber-700'}`}>
                            {q.answered ? 'Answered' : 'Open'}
                          </span>
                        </div>
                        <p className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          {q.answered ? 'Answer from the meeting' : 'Follow-up needed'}
                        </p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {q.answered ? q.answer || 'Answer recorded.' : q.context || 'No follow-up noted yet.'}
                        </p>
                        {q.answered ? null : answeringId === q.id ? (
                          <div className="mt-3 space-y-2">
                            <textarea
                              value={answerDraft}
                              onChange={(e) => setAnswerDraft(e.target.value)}
                              rows={2}
                              placeholder="Record the answer agreed in the meeting"
                              className="w-full rounded-xl border border-input bg-card px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => submitAnswer(q.id)}
                                disabled={!answerDraft.trim()}
                                className="rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                              >
                                Save answer
                              </button>
                              <button
                                onClick={() => { setAnsweringId(null); setAnswerDraft(''); setQuestionError(''); }}
                                className="rounded-xl px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            onClick={() => { setAnsweringId(q.id); setAnswerDraft(''); setQuestionError(''); }}
                            className="mt-3 text-xs font-semibold text-primary hover:underline"
                          >
                            Add an answer
                          </button>
                        )}
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                          {q.owner ? (
                            <span className="flex items-center gap-2 text-xs text-muted-foreground">
                              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">{initials(q.owner)}</span>
                              Owner · {q.owner}
                            </span>
                          ) : <span />}
                          {q.source_timestamp !== undefined && q.source_timestamp !== null ? (
                            <button onClick={() => jumpTo(q.source_timestamp)} className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                              <Icon.PlaySolid className="h-3 w-3" /> {clock(q.source_timestamp)} · View transcript
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : questions.length ? (
                  <p className="mt-4 text-sm text-muted-foreground">No questions in this view. Try another filter.</p>
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">No questions were raised in this meeting yet.</p>
                )}

                {openQuestions.length ? (
                  <div className="mt-4 flex items-start gap-3 rounded-xl bg-primary/5 p-4">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><Icon.Shield className="h-3.5 w-3.5" /></span>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">An owner, not an assumption.</span> An open question is not a decision. Capture the answer when the review is complete and keep its source attached.
                    </p>
                  </div>
                ) : null}
              </section>
            ) : null}

            {activeTab === 'risks' ? (
              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <h2 className="text-[17px] font-bold text-foreground">Risks &amp; blockers</h2>
                {risks.length ? (
                  <div className="mt-4 space-y-3">
                    {risks.map((r, i) => (
                      <div key={i} className="flex items-start gap-3 rounded-xl border border-border p-4">
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-amber-100 text-amber-700"><Icon.Shield className="h-3.5 w-3.5" /></span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-foreground">{typeof r === 'string' ? r : r.risk || r.text || r.description || JSON.stringify(r)}</p>
                          {r?.severity ? <p className="mt-1 text-xs capitalize text-muted-foreground">{r.severity} severity</p> : null}
                          {r?.source_timestamp !== undefined && r?.source_timestamp !== null ? (
                            <button onClick={() => jumpTo(r.source_timestamp)} className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                              <Icon.PlaySolid className="h-3 w-3" /> {clock(r.source_timestamp)} · Source
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">No risks flagged in this meeting.</p>
                )}
              </section>
            ) : null}

            {activeTab === 'followups' ? (
              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <div className="flex items-center justify-between">
                  <h2 className="text-[17px] font-bold text-foreground">Follow-ups</h2>
                  <button onClick={() => { setShowEmailModal(true); }} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-surface-soft">
                    <Icon.Plus className="h-3.5 w-3.5" /> Draft recap email
                  </button>
                </div>
                {followUps.length ? (
                  <div className="mt-4 space-y-3">
                    {followUps.map((f, i) => (
                      <div key={i} className="rounded-xl border border-border bg-surface-soft p-4 text-sm text-foreground">
                        {typeof f === 'string' ? f : f.followup || f.text || f.follow_up || JSON.stringify(f)}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">No follow-ups detected. Action items appear under the Actions tab.</p>
                )}
              </section>
            ) : null}

            {activeTab === 'files' ? (
              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <h2 className="text-[17px] font-bold text-foreground">Files</h2>
                <div className="mt-4 divide-y divide-border">
                  <div className="flex items-center gap-4 py-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-soft text-primary"><Icon.Headphones className="h-[18px] w-[18px]" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-foreground">{meeting.audio_url ? 'Recording' : 'No recording attached'}</p>
                      <p className="text-xs text-muted-foreground">{meeting.audio_url ? `${clock(totalDuration)} · plays in the player above` : 'Record or upload audio to add a file'}</p>
                    </div>
                    {meeting.audio_url ? <a href={meeting.audio_url} download={`${slug}.webm`} className="text-xs font-semibold text-primary hover:underline">Download</a> : null}
                  </div>
                  <div className="flex items-center gap-4 py-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-soft text-primary"><Icon.List className="h-[18px] w-[18px]" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-foreground">Transcript</p>
                      <p className="text-xs text-muted-foreground">{segments.length ? `${segments.length} passages · ${people.filter((p) => p.passages).length} speakers` : 'No transcript yet'}</p>
                    </div>
                    {segments.length ? (
                      <div className="flex gap-3 text-xs font-semibold text-primary">
                        <button onClick={() => download(`${slug}-transcript.txt`, segments.map((s) => `[${clock(s.start_time)}] ${speakerName(s)}: ${s.text}`).join('\n'))} className="hover:underline">.txt</button>
                        <button onClick={() => download(`${slug}-transcript.json`, JSON.stringify(segments, null, 2), 'application/json')} className="hover:underline">.json</button>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-4 py-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-soft text-primary"><Icon.Template className="h-[18px] w-[18px]" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-foreground">Meeting notes</p>
                      <p className="text-xs text-muted-foreground">Rendered from summary, decisions and action items</p>
                    </div>
                    <div className="flex gap-3 text-xs font-semibold text-primary">
                      <button onClick={() => saveExport('pdf')} className="hover:underline">{exporting === 'pdf' ? '…' : 'PDF'}</button>
                      <button onClick={() => saveExport('docx')} className="hover:underline">{exporting === 'docx' ? '…' : 'DOCX'}</button>
                      <button onClick={() => download(`${slug}.md`, notesText(), 'text/markdown;charset=utf-8')} className="hover:underline">MD</button>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 py-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-soft text-primary"><Icon.Tag className="h-[18px] w-[18px]" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-foreground">Tags &amp; folder</p>
                      <p className="text-xs text-muted-foreground">Organise this meeting inside your workspace</p>
                    </div>
                    <Link href="/dashboard/folders" className="text-xs font-semibold text-primary hover:underline">Manage</Link>
                  </div>
                </div>
              </section>
            ) : null}

            {activeTab === 'activity' ? (
              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[17px] font-bold text-foreground">Meeting activity</h2>
                    <p className="mt-1 text-xs text-muted-foreground">From the first recorded moment to the latest note and access change.</p>
                  </div>
                  <button
                    onClick={exportActivity}
                    disabled={!visibleActivity.length}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-surface-soft disabled:opacity-50"
                  >
                    <Icon.Download className="h-3.5 w-3.5" /> Export activity
                  </button>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {activityChips.map((chip) => (
                    <button
                      key={chip.key}
                      onClick={() => setActivityFilter(chip.key)}
                      className={`rounded-full px-3 py-1 text-[11px] font-semibold ${activityFilter === chip.key ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`}
                    >
                      {chip.label}{chip.count ? ` · ${chip.count}` : ''}
                    </button>
                  ))}
                  <span className="ml-auto text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Newest first</span>
                </div>

                {activityDays.length ? (
                  <div className="mt-6 space-y-7">
                    {activityDays.map((day) => (
                      <div key={day.label}>
                        <p className="text-xs font-bold text-foreground">{day.label}</p>
                        <div className="mt-3">
                          {day.entries.map((entry, index) => {
                            const copy = describeActivity(entry);
                            const Glyph = Icon[copy.icon];
                            const last = index === day.entries.length - 1;
                            return (
                              <div key={entry.id} className="relative flex gap-3 pb-5">
                                {last ? null : <span className="absolute left-4 top-9 h-[calc(100%-2rem)] w-px bg-border" />}
                                <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                                  <Glyph className="h-4 w-4" />
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start justify-between gap-3">
                                    <p className="text-sm font-semibold leading-snug text-foreground">{copy.title}</p>
                                    <span className="shrink-0 text-[11px] text-muted-foreground">
                                      {new Date(entry.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                                    </span>
                                  </div>
                                  {copy.detail ? <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{copy.detail}</p> : null}
                                  <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">{copy.tag}</p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                    <p className="text-xs text-muted-foreground">Beginning of this meeting&apos;s activity</p>
                  </div>
                ) : (
                  <p className="mt-6 text-sm text-muted-foreground">
                    {activity.length
                      ? 'No events in this filter.'
                      : 'Nothing recorded yet. Start or upload a recording and every later change will show up here.'}
                  </p>
                )}
              </section>
            ) : null}
          </div>

          <aside className="space-y-5">
            {activeTab === 'transcript' ? (
              <>
                <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
                  <div className="flex items-start justify-between">
                    <h2 className="text-[15px] font-bold text-foreground">Rename speaker</h2>
                    <button onClick={() => setRenameId('')} aria-label="Close" className="text-sm text-muted-foreground hover:text-foreground">✕</button>
                  </div>
                  {renameId ? (
                    <div className="mt-4 space-y-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">{initials(renameValue || 'Speaker')}</span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-foreground">{renameValue || 'Speaker'}</p>
                          <p className="text-xs text-muted-foreground">{people.find((p) => p.speakerId === renameId)?.passages || 0} passages in this recording</p>
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-muted-foreground">Display name</label>
                        <input
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          className="w-full rounded-xl border border-primary bg-card px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/25"
                        />
                      </div>
                      <p className="text-xs text-muted-foreground">Applies to every passage from this speaker in the transcript.</p>
                      <div className="flex justify-end gap-2">
                        <button onClick={() => setRenameId('')} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-surface-soft">Cancel</button>
                        <button onClick={saveSpeaker} disabled={renaming} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                          {renaming ? 'Saving…' : 'Save speaker name'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-muted-foreground">Select a speaker avatar or the pencil next to a name to rename them across the transcript.</p>
                  )}
                </section>

                <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
                  <h2 className="text-[15px] font-bold text-foreground">Language &amp; confidence</h2>
                  <div className="mt-4 flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Transcript language</span>
                    <span className="rounded-md bg-surface-soft px-2.5 py-1 text-xs font-semibold text-foreground">{transcriptLanguages.length ? transcriptLanguages.map((l) => languageLabel(l)).join(', ') : 'Auto-detect'}</span>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">Auto-detected from the original audio.</p>
                  <div className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
                    Confidence estimates transcription accuracy. High is 90% and above.
                  </div>
                  {uncertainCount ? (
                    <button onClick={() => setQuery('')} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                      Review {uncertainCount} uncertain passage{uncertainCount === 1 ? '' : 's'} <Icon.Arrow className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </section>

                <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
                  <h2 className="flex items-center gap-2 text-[13px] font-bold text-amber-900"><Icon.Help className="h-4 w-4" /> Listen before correcting</h2>
                  <p className="mt-2 text-xs leading-relaxed text-amber-900/90">Background noise and overlapping voices can affect words and speaker attribution. Use the player above to check a passage before editing notes.</p>
                </section>
              </>
            ) : activeTab === 'activity' ? (
              <>
                <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
                  <h2 className="text-[15px] font-bold text-foreground">Current access</h2>
                  <div className="mt-4 space-y-2 text-xs text-muted-foreground">
                    <p className="flex items-start gap-2"><Icon.Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /> Private to you unless you share it.</p>
                    <p>{participants.length ? `${participants.length} ${participants.length === 1 ? 'person' : 'people'} named in this meeting` : 'No collaborators named yet'}</p>
                    <p>
                      {recapEvents.length
                        ? `${recapEvents.length} recap${recapEvents.length === 1 ? '' : 's'} sent to ${recappedTo} recipient${recappedTo === 1 ? '' : 's'}`
                        : 'No recap has been sent'}
                    </p>
                  </div>
                  <button
                    onClick={() => setShowShareMenu(true)}
                    className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                  >
                    Manage meeting access <Icon.ArrowUpRight className="h-3 w-3" />
                  </button>
                </section>

                <section className="rounded-2xl bg-nav-active p-5">
                  <h2 className="flex items-center gap-2 text-[13px] font-bold text-primary"><Icon.Clock className="h-4 w-4" /> A clear record of changes</h2>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Recording, processing, edits and sharing events stay attached to this meeting. Times shown in your local time.</p>
                </section>
              </>
            ) : (
              <>
                <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
                  <h2 className="text-[15px] font-bold text-foreground">Next steps · {openActions.length}</h2>
                  <div className="mt-4 space-y-4">
                    {openActions.length ? (
                      openActions.slice(0, 3).map((item) => (
                        <div key={item.id}>
                          <p className="text-sm font-semibold leading-snug text-foreground">{item.task}</p>
                          <p className="mt-1 text-xs text-muted-foreground">{item.assignee || 'Unassigned'}{item.due_date ? ` · ${new Date(item.due_date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}` : ''}</p>
                          {item.source_timestamp !== undefined && item.source_timestamp !== null ? (
                            <button onClick={() => jumpTo(item.source_timestamp)} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                              <Icon.PlaySolid className="h-3 w-3" /> {clock(item.source_timestamp)} · Source
                            </button>
                          ) : null}
                        </div>
                      ))
                    ) : (
                      <p className="text-sm text-muted-foreground">Every action item is done.</p>
                    )}
                  </div>
                </section>

                {moments.length ? (
                  <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
                    <h2 className="text-[15px] font-bold text-foreground">Jump to a moment</h2>
                    <div className="mt-4 space-y-3">
                      {moments.map((m, i) => (
                        <button key={i} onClick={() => jumpTo(m.at)} className="flex items-start gap-2 text-left">
                          <Icon.PlaySolid className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                          <span className="text-xs font-semibold text-primary hover:underline">{clock(m.at)} · {firstSentence(m.label) || m.label}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}

                <section className="rounded-2xl bg-nav-active p-5">
                  <h2 className="flex items-center gap-2 text-[13px] font-bold text-primary"><Icon.Lock className="h-4 w-4" /> Ready for review, not yet shared</h2>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">No recap has been sent. Review your notes, then use Share to email them or post to Slack.</p>
                </section>
              </>
            )}
          </aside>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
          <span>AI-generated notes · Verify names, decisions and suggested owners against the recording.</span>
          <span>{meeting.status === 'archived' ? 'Archived' : `Saved · ${prettyType(meeting.meeting_type)}`}</span>
        </div>
      </div>

      {showSlackModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-card p-6 shadow-panel">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="text-base font-bold text-foreground">Share notes to Slack</h2>
              <button onClick={() => { setShowSlackModal(false); setSlackError(''); }} className="text-sm font-medium text-muted-foreground hover:text-foreground">Close</button>
            </div>
            {slackSuccess ? (
              <div className="rounded-xl bg-green-100 p-4 text-center text-sm font-semibold text-green-700">Notes shared to Slack.</div>
            ) : (
              <div className="space-y-4">
                {slackError ? <div className="rounded-xl bg-red-100 p-3 text-xs font-medium text-red-700">{slackError}</div> : null}
                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">Select Slack channel</label>
                  <select
                    value={selectedSlackChannel}
                    onChange={(e) => setSelectedSlackChannel(e.target.value)}
                    className="w-full rounded-xl border border-input bg-card px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none"
                  >
                    <option value="">Default configured channel</option>
                    {slackChannels.map((c) => <option key={c.id} value={c.id}>#{c.name}{c.isPrivate ? ' (Private)' : ''}</option>)}
                  </select>
                </div>
                <p className="text-xs text-muted-foreground">Posts the executive summary, key points and open action items into your channel.</p>
                <div className="flex justify-end gap-2">
                  <button onClick={() => setShowSlackModal(false)} className="rounded-lg border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-surface-soft">Cancel</button>
                  <button onClick={sendSlack} disabled={sendingSlack} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                    {sendingSlack ? 'Sending…' : 'Post to Slack'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {showEmailModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg space-y-4 rounded-2xl border border-border bg-card p-6 shadow-panel">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="text-base font-bold text-foreground">Share meeting notes</h2>
              <button onClick={() => setShowEmailModal(false)} className="text-sm font-medium text-muted-foreground hover:text-foreground">Close</button>
            </div>
            {emailSuccess ? (
              <div className="rounded-xl bg-green-100 p-4 text-center text-sm font-semibold text-green-700">Meeting notes sent.</div>
            ) : (
              <form onSubmit={sendEmail} className="space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">Recipient emails</label>
                  <input
                    type="text"
                    required
                    placeholder="name@company.com, name@company.com"
                    value={emailRecipients}
                    onChange={(e) => setEmailRecipients(e.target.value)}
                    className="w-full rounded-xl border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">Subject line</label>
                  <input
                    value={emailSubject}
                    onChange={(e) => setEmailSubject(e.target.value)}
                    className="w-full rounded-xl border border-input bg-card px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/25"
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  {participants.length ? (
                    <p className="mr-auto text-xs text-muted-foreground">{participants.length} participant{participants.length === 1 ? '' : 's'} on this meeting</p>
                  ) : null}
                  <button type="button" onClick={() => setShowEmailModal(false)} className="rounded-lg border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-surface-soft">Cancel</button>
                  <button type="button" onClick={openRecapMail} disabled={sendingEmail} className="rounded-lg border border-border px-4 py-2 text-xs font-semibold text-foreground hover:bg-surface-soft disabled:opacity-50">
                    Open in your mail app
                  </button>
                  {!googleStatus?.canUseGmail ? (
                    <button type="button" onClick={() => connectCapability('gmail')} disabled={sendingEmail || syncing === 'gmail'} className="rounded-lg border border-border px-4 py-2 text-xs font-semibold text-foreground hover:bg-surface-soft disabled:opacity-50">
                      {syncing === 'gmail' ? 'Opening Google…' : 'Turn on Gmail'}
                    </button>
                  ) : null}
                  {googleStatus?.canUseGmail ? (
                    <button type="button" onClick={sendGmail} disabled={sendingEmail} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                      {sendingEmail ? 'Sending…' : 'Send via Gmail'}
                    </button>
                  ) : (
                    <button type="submit" disabled={sendingEmail} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                      {sendingEmail ? 'Sending…' : 'Send notes'}
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      ) : null}

      {error && meeting ? (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-destructive px-4 py-2.5 text-sm font-semibold text-destructive-foreground shadow-panel">
          <span className="flex items-center gap-3">{error}<button onClick={() => setError('')} className="opacity-80 hover:opacity-100">Dismiss</button></span>
        </div>
      ) : null}
    </main>
  );
}
