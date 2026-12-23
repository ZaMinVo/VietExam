import type { AttemptEvent, OptionId, QuestionId, RichBlock } from "@vietexam/core/schema";

export interface StudentExamQuestion {
  id: QuestionId;
  position: number;
  stem: RichBlock[];
  options: { id: OptionId; content: RichBlock[] }[];
}

export interface StudentExamPayload {
  /** Tùy chọn: giáo viên mã hóa đề trước khi relay cấp session_id; client luôn lấy từ link (#). */
  session_id?: string;
  title: string;
  variant_code: string;
  ends_at?: string;
  questions: StudentExamQuestion[];
}

export interface StudentRevealItem {
  correct: OptionId[];
  explanation?: RichBlock[];
}

export interface StudentRevealPayload {
  session_id?: string;
  answers: Record<QuestionId, StudentRevealItem>;
}

export interface RelaySessionResponse {
  status: "open" | "closed";
  exam_ciphertext: string;
  reveal_ciphertext: string | null;
}

export interface RelayPutAttemptBody {
  seq: number;
  submitted: boolean;
  ciphertext: string;
}

export interface StudentAttemptRecord {
  session_id: string;
  attempt_id: string;
  student_code: string;
  variant_code: string;
  current_seq: number;
  last_acked_seq: number;
  submitted: boolean;
  events: AttemptEvent[];
  pending_seq: number | null;
  pending_ciphertext: string | null;
  session_closed: boolean;
  last_error: string | null;
  updated_at: string;
}
