import OpenAI from 'openai';
import { config } from '../config';
import { languagePromptName } from './languages';

export interface MeetingAnalysis {
  summary: string;
  executiveSummary: string;
  topics: string[];
  decisions: Array<{
    decision: string;
    timestamp?: number;
  }>;
  actionItems: Array<{
    task: string;
    assignee?: string;
    dueDate?: string;
    priority: 'low' | 'medium' | 'high';
  }>;
  questions: Array<{
    question: string;
    context?: string;
    owner?: string;
    timestamp?: number;
  }>;
  risks: string[];
  followUps: string[];
  sentiment: 'positive' | 'neutral' | 'negative';
  keyPoints: string[];
}

export interface MeetingAnalyzer {
  analyzeMeeting(
    transcript: string,
    meetingType?: string,
    meetingTitle?: string,
    outputLanguage?: string,
  ): Promise<MeetingAnalysis>;
}

export interface TextTranslator {
  translate(text: string, targetLanguage: string): Promise<string>;
}

export interface IAnalysisService extends MeetingAnalyzer, TextTranslator {}

function optionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function optionalSeconds(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

export function normalizeQuestions(value: unknown): MeetingAnalysis['questions'] {
  if (!Array.isArray(value)) return [];

  const questions: MeetingAnalysis['questions'] = [];
  for (const entry of value) {
    if (typeof entry === 'string') {
      const question = optionalText(entry);
      if (question) questions.push({ question });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;

    const raw = entry as Record<string, unknown>;
    const question =
      optionalText(raw.question) ||
      optionalText(raw.text) ||
      optionalText(raw.title);
    if (!question) continue;

    questions.push({
      question,
      context: optionalText(raw.context),
      owner: optionalText(raw.owner),
      timestamp: optionalSeconds(raw.timestamp ?? raw.time ?? raw.start_time),
    });
  }
  return questions;
}

export function normalizeAnalysis(payload: unknown): MeetingAnalysis {
  const raw = (payload || {}) as Record<string, unknown>;
  return { ...raw, questions: normalizeQuestions(raw.questions) } as MeetingAnalysis;
}

export class AnalysisService implements IAnalysisService {
  private openai: OpenAI | null = null;

  constructor() {
    if (config.ai.openaiApiKey && config.ai.openaiApiKey.trim().length > 0) {
      this.openai = new OpenAI({ apiKey: config.ai.openaiApiKey });
    }
  }

  async analyzeMeeting(
    transcript: string,
    meetingType?: string,
    meetingTitle?: string,
    outputLanguage?: string,
  ): Promise<MeetingAnalysis> {
    if (this.openai && transcript.trim().length > 0) {
      const languageName = languagePromptName(outputLanguage);
      const languageRule = languageName
        ? `Write every text value ("summary", "executiveSummary", "topics", "decisions", "actionItems", "questions", "risks", "followUps", "keyPoints") in ${languageName}. Keep proper nouns, company names, numbers, dates and currency exactly as spoken.\n\n`
        : '';
      const prompt = `Analyze this meeting transcript and extract:
1. A concise summary (2-3 sentences)
2. An executive summary (1 sentence)
3. Key topics discussed
4. Decisions made
5. Action items with assignees and deadlines
6. Outstanding questions, each with who owns answering it and what is still needed to resolve it
7. Risks and concerns identified
8. Follow-up actions needed
9. Overall sentiment (positive, neutral, negative)
10. Key points or takeaways

IMPORTANT: Only extract information explicitly stated in the transcript. Do not invent or assume information.

${languageRule}Transcript:
${transcript}

Respond in JSON format:
{
  "summary": "...",
  "executiveSummary": "...",
  "topics": ["..."],
  "decisions": [{"decision": "...", "timestamp": 123}],
  "actionItems": [{"task": "...", "assignee": "...", "dueDate": "...", "priority": "medium"}],
  "questions": [{"question": "...", "context": "...", "owner": "...", "timestamp": 123}],
  "risks": ["..."],
  "followUps": ["..."],
  "sentiment": "positive|neutral|negative",
  "keyPoints": ["..."]
}`;

      for (const model of [config.ai.analysisModel, config.ai.analysisFallbackModel]) {
        try {
          const response = await this.openai.chat.completions.create({
            model,
            messages: [
              {
                role: 'system',
                content: 'You are an assistant that analyzes meeting transcripts. Extract only factual information from the transcript. Never hallucinate or invent details.',
              },
              { role: 'user', content: prompt },
            ],
            response_format: { type: 'json_object' },
            temperature: 0.3,
          });

          const content = response.choices[0].message.content;
          if (content) {
            return normalizeAnalysis(JSON.parse(content));
          }
        } catch (err) {
          console.error(`[AI-ALERT] analysis model "${model}" failed:`, err);
        }
      }
    }

    return this.heuristicAnalysis(transcript, meetingType, meetingTitle);
  }

  private heuristicAnalysis(transcript: string, meetingType?: string, meetingTitle?: string): MeetingAnalysis {
    const sentences = transcript
      .split(/(?<=[.?!])\s+/)
      .map(s => s.trim())
      .filter(s => s.length > 0);

    const actionItems: MeetingAnalysis['actionItems'] = [];
    const decisions: MeetingAnalysis['decisions'] = [];
    const topics: string[] = [];
    const questions: MeetingAnalysis['questions'] = [];
    const risks: string[] = [];
    const followUps: string[] = [];
    const keyPoints: string[] = [];

    const taskTriggers = ['will', 'need to', 'must', 'action', 'follow up', 'assigned', 'task', 'prepare', 'review', 'deliver', 'send', 'schedule'];
    const decisionTriggers = ['decided', 'agreed', 'approved', 'confirmed', 'chosen', 'conclusion', 'resolved'];
    const riskTriggers = ['risk', 'concern', 'issue', 'problem', 'challenge', 'obstacle', 'worried', 'uncertain'];
    const followUpTriggers = ['follow up', 'check in', 'next time', 'schedule', 'meet again', 'revisit'];

    sentences.forEach((sentence) => {
      const lower = sentence.toLowerCase();

      if (sentence.endsWith('?')) {
        questions.push({ question: sentence.replace(/^[A-Z][a-z]+ \d+:\s*/, '') });
      }

      if (decisionTriggers.some(t => lower.includes(t))) {
        decisions.push({
          decision: sentence.replace(/^[A-Z][a-z]+ \d+:\s*/, ''),
        });
      } else if (taskTriggers.some(t => lower.includes(t))) {
        let assignee: string | undefined;
        if (lower.includes('speaker 1')) assignee = 'Speaker 1';
        else if (lower.includes('speaker 2')) assignee = 'Speaker 2';

        actionItems.push({
          task: sentence.replace(/^[A-Z][a-z]+ \d+:\s*/, ''),
          assignee,
          priority: lower.includes('urgent') || lower.includes('must') ? 'high' : 'medium',
        });
      }

      if (riskTriggers.some(t => lower.includes(t))) {
        risks.push(sentence);
      }

      if (followUpTriggers.some(t => lower.includes(t))) {
        followUps.push(sentence);
      }
    });

    const summary = sentences.length > 0
      ? sentences.slice(0, 3).join(' ')
      : '';

    const executiveSummary = sentences.length > 0
      ? sentences[0]
      : '';

    const negativeWords = ['problem', 'issue', 'failed', 'delay', 'concern', 'risk', 'worried'];
    const positiveWords = ['success', 'great', 'excellent', 'achieved', 'completed', 'approved', 'agreed'];
    const lowerTranscript = transcript.toLowerCase();
    const negativeCount = negativeWords.filter(w => lowerTranscript.includes(w)).length;
    const positiveCount = positiveWords.filter(w => lowerTranscript.includes(w)).length;
    let sentiment: 'positive' | 'neutral' | 'negative' = 'neutral';
    if (positiveCount > negativeCount) sentiment = 'positive';
    if (negativeCount > positiveCount) sentiment = 'negative';

    return {
      summary,
      executiveSummary,
      topics,
      decisions,
      actionItems,
      questions,
      risks,
      followUps,
      sentiment,
      keyPoints,
    };
  }

  async translate(text: string, targetLanguage: string): Promise<string> {
    const languageName = languagePromptName(targetLanguage);
    if (this.openai && languageName) {
      for (const model of [config.ai.analysisModel, config.ai.analysisFallbackModel]) {
        try {
          const response = await this.openai.chat.completions.create({
            model,
            messages: [
              {
                role: 'system',
                content: `Translate the following text to ${languageName}. Maintain the meaning and tone.`,
              },
              { role: 'user', content: text },
            ],
            temperature: 0.3,
          });

          return response.choices[0].message.content || text;
        } catch (err) {
          console.error(`[AI-ALERT] translation model "${model}" failed:`, err);
        }
      }
    }
    return text;
  }
}
