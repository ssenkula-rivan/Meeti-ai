export interface User {
  id: string;
  email: string;
  phone?: string;
  password_hash?: string;
  email_verified: boolean;
  phone_verified: boolean;
  created_at: Date;
  updated_at: Date;
  last_active_at?: Date;
  status: 'active' | 'suspended' | 'deleted';
}

export interface Profile {
  user_id: string;
  full_name?: string;
  profile_photo_url?: string;
  country?: string;
  timezone?: string;
  preferred_language: string;
  output_language: string;
  date_format: string;
  time_format: string;
  use_case?: string;
}

export interface Meeting {
  id: string;
  user_id: string;
  organization_id?: string;
  title: string;
  meeting_type: string;
  status: 'draft' | 'recording' | 'processing' | 'completed' | 'failed' | 'archived';
  recording_quality: string;
  detected_languages?: string[];
  source_language?: string;
  output_language: string;
  consent_confirmed?: boolean;
  consent_confirmed_at?: Date | null;
  consent_version?: string | null;
  duration_seconds?: number;
  started_at?: Date;
  ended_at?: Date;
  created_at: Date;
  updated_at: Date;
  content?: string | null;
  agenda?: string | null;
  objectives?: string | null;
  meeting_date?: Date | null;
  metadata?: any;
}

export interface Recording {
  id: string;
  meeting_id: string;
  storage_path: string;
  file_size_bytes?: number;
  duration_seconds?: number;
  format?: string;
  sample_rate?: number;
  channels?: number;
  uploaded_at: Date;
  delete_after?: Date;
}

export interface AudioChunk {
  id: string;
  recording_id: string;
  chunk_index: number;
  storage_path: string;
  file_size_bytes?: number;
  duration_seconds?: number;
  uploaded_at: Date;
  processed: boolean;
}

export interface Transcript {
  id: string;
  meeting_id: string;
  language?: string;
  provider?: string;
  provider_job_id?: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  confidence_score?: number;
  word_count?: number;
  created_at: Date;
  completed_at?: Date;
}

export interface TranscriptSegment {
  id: string;
  transcript_id: string;
  segment_index: number;
  speaker_id?: string;
  start_time: number;
  end_time: number;
  text: string;
  language?: string;
  translated_text?: string;
  confidence?: number;
}

export interface Speaker {
  id: string;
  meeting_id: string;
  speaker_label: string;
  display_name?: string;
  created_at: Date;
}

export interface ActionItem {
  id: string;
  meeting_id: string;
  task: string;
  assignee?: string;
  assignee_user_id?: string;
  due_date?: Date;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled' | 'overdue';
  priority: string;
  source_timestamp?: number;
  confidence: string;
  created_at: Date;
  completed_at?: Date;
}

export interface MeetingSummary {
  id: string;
  meeting_id: string;
  summary: string;
  executive_summary?: string;
  source?: 'ai' | 'template' | 'manual';
  version: number;
  model_version?: string;
  created_at: Date;
}

export interface MeetingDecision {
  id: string;
  meeting_id: string;
  decision: string;
  context?: string;
  source_timestamp?: number;
  confidence: string;
  created_at: Date;
}

export interface MeetingQuestion {
  id: string;
  meeting_id: string;
  question: string;
  context?: string;
  owner?: string;
  answered: boolean;
  answer?: string;
  source_timestamp?: number;
  created_at: Date;
}

export type VerificationPurpose = 'email' | 'phone' | 'password_reset' | 'deletion';

export interface VerificationToken {
  id: string;
  user_id: string;
  purpose: VerificationPurpose;
  token_hash: string;
  expires_at: Date;
  attempts: number;
  consumed_at?: Date | null;
  created_at: Date;
}

export type OAuthFlowPurpose = 'login' | 'connect';

export interface OAuthState {
  id: string;
  user_id: string | null;
  purpose: OAuthFlowPurpose;
  scopes: string | null;
  state_hash: string;
  code_verifier: string | null;
  expires_at: Date;
  consumed_at?: Date | null;
  created_at: Date;
}

export interface AuditLog {
  id: string;
  user_id?: string;
  organization_id?: string;
  action: string;
  resource_type?: string;
  resource_id?: string;
  ip_address?: string;
  user_agent?: string;
  metadata: Record<string, unknown>;
  created_at: Date;
}

export interface AuditLogWithActor extends AuditLog {
  actor_name?: string;
}

export interface Subscription {
  id: string;
  user_id?: string;
  organization_id?: string;
  plan_id?: string;
  status: 'active' | 'cancelled' | 'past_due' | 'paused' | 'expired';
  current_period_start?: Date;
  current_period_end?: Date;
  cancel_at?: Date;
  cancelled_at?: Date;
  provider?: string;
  provider_subscription_id?: string;
  created_at: Date;
  updated_at: Date;
}

export type AssistantRole = 'user' | 'assistant';

export type AssistantMode = 'ai' | 'search';

export interface AssistantSource {
  meetingId: string;
  title: string;
  kind: 'summary' | 'decision' | 'action' | 'question';
  quote?: string;
}

export interface AssistantMessage {
  id: string;
  user_id: string;
  role: AssistantRole;
  content: string;
  mode: AssistantMode | null;
  model: string | null;
  tokens: number;
  sources: AssistantSource[] | null;
  created_at: Date;
}

export interface RevokedPrincipal {
  user_id: string;
  revoked_at: Date;
}

export interface RevokedToken {
  token_id: string;
  user_id: string;
  expires_at: Date;
}

export interface MeetingDigest {
  id: string;
  title: string;
  status: Meeting['status'];
  occurred_at: Date | null;
  executive_summary: string | null;
  summary: string | null;
  decisions: string[];
  actions: string[];
  questions: string[];
}
