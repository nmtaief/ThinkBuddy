export type UserRole = "student" | "parent" | "admin";

export interface SessionUser {
  id: string;
  name: string;
  role: UserRole;
  student_id?: string;
  active_child_id?: string;
  class_level?: number;
  medium?: string;
  exam_type?: string;
  onboarding_completed?: boolean;
  is_demo?: boolean;
}

export interface ClientConfig {
  platform?: string;
  min_supported_version?: string;
  quiz_security_mode?: string;
  limits?: Record<string, any>;
  observance_catalog: Array<{ id: string; name_bn: string; name_en: string; date?: string; start_date?: string; end_date?: string }>;
  assessed_quiz_banner?: {
    title_bn: string;
    title_en: string;
    body_bn: string;
    body_en: string;
  };
  features?: Record<string, boolean>;
}

export interface PageStudyBreakdown {
  page: number;
  title: string;
  summary_bn: string;
  key_points: string[];
}

export interface HomeworkTask {
  id: string;
  title_bn: string;
  completed: boolean;
}

export interface StudyTask {
  id: string;
  subject: string;
  title: string;
  task_type: "study" | "revision" | "quiz";
  estimated_minutes: number;
  status: "pending" | "completed";
  guidelines?: string;
  book_title?: string;
  chapter_title?: string;
  printed_page_start?: number;
  printed_page_end?: number;
  chapter_part?: number;
  chapter_total_parts?: number;
  pages_breakdown?: PageStudyBreakdown[];
  homework_tasks?: HomeworkTask[];
}

export interface TodayPayload {
  student_id: string;
  date: string;
  day_type: "school_day" | "holiday";
  streak_days: number;
  tasks_completed_count: number;
  tasks_total_count: number;
  remaining_minutes: number;
  exam_countdown?: {
    exam_name: string;
    days_left: number;
    exam_date: string;
  };
  tasks: StudyTask[];
}

export interface ChildSummary {
  student_id: string;
  name: string;
  class_level: number;
  streak_days: number;
  mastery_percent?: number;
  today_minutes_spent: number;
  [key: string]: any;
}

export interface AISuggestion {
  id: string;
  title?: string;
  description?: string;
  status?: string;
  [key: string]: any;
}

export interface AutoAdjustment {
  id: string;
  reason?: string;
  created_at?: string;
  [key: string]: any;
}

export interface StudentChangeRequest {
  id: string;
  student_id?: string;
  reason?: string;
  status?: string;
  [key: string]: any;
}

export interface ChatCitation {
  book_title: string;
  chapter_title: string;
  chapter_number?: number | null;
  printed_page: number;
  snippet?: string;
}

export interface ChatMessage {
  id: string;
  sender: "user" | "assistant";
  text: string;
  timestamp: string;
  isStreaming?: boolean;
  citations?: ChatCitation[];
  writingFeedback?: any;
  retryMessageId?: string;
  isError?: boolean;
}

export interface StudySetup {
  blocked_observances?: string[];
  [key: string]: any;
}

export interface UploadedStudyNote {
  id: string;
  title: string;
  subject?: string;
  created_at: string;
  url?: string;
  time_spent_seconds: number;
  [key: string]: any;
}

export interface QuizOption {
  id: string;
  text: string;
}

export interface QuizItem {
  position: number;
  item_nonce: string;
  question_text: string;
  options: QuizOption[];
  concept_id?: string;
  chapter_id?: string;
  language?: string;
}

export interface QuizAttempt {
  attempt_id: string;
  attempt_token?: string;
  deadline_at?: string;
  total_items?: number;
  current_item: QuizItem;
}

export interface QuizReviewItem {
  position: number;
  question_text: string;
  is_correct: boolean;
  explanation?: string;
  concept_id?: string;
  chapter_id?: string;
  language?: string;
  options?: QuizOption[];
  selected_option_id?: string;
  selected_answer_text?: string;
  correct_option_id?: string;
  correct_answer_text?: string;
}
