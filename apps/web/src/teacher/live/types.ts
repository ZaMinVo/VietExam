import type { AttemptEvent, OptionId, QuestionId, RichBlock } from "@vietexam/core/schema";
import type { SessionKey } from "./liveCrypto";

export interface LiveCounts {
  joined: number;
  submitted: number;
}

export interface LiveExamQuestion {
  id: QuestionId;
  position: number;
  stem: RichBlock[];
  options: { id: OptionId; content: RichBlock[] }[];
}

export interface LiveExamPayload {
  /** Không chứa session_id vì đề được mã hóa trước khi relay cấp session_id. */
  title: string;
  variant_code: string;
  ends_at: string;
  questions: LiveExamQuestion[];
}

export interface LiveRevealPayload {
  answers: Record<QuestionId, { correct: OptionId[]; explanation?: RichBlock[] }>;
}

export interface PulledAttemptSummary {
  attempt_id: string;
  student_code: string;
  seq: number;
  submitted: boolean;
  answered_count: number;
  total_count: number;
  events: AttemptEvent[];
}

export interface ActiveLiveSession {
  relayBase: string;
  sessionId: string;
  teacherToken: string;
  keyString: string;
  sessionKey: SessionKey;
  joinLink: string;
  title: string;
  variantCode: string;
  endsAt: string;
  expiresAt: string;
  status: "open" | "closed";
  revealed: boolean;
  questionCount: number;
  /** Thứ tự question_id theo vị trí trên mã đề đã phát (index 0 = câu 1). */
  questionOrder?: string[];
  revealPayload: LiveRevealPayload;
}
