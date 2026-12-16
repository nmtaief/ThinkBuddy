export type UserRole = "student" | "parent" | "admin";

export interface SessionUser {
  id: string;
  name: string;
  phone?: string;
  role: UserRole;
  family_id?: string;
  student_id?: string; // If role === 'student'
  active_child_id?: string; // If role === 'parent'
  is_pro_subscriber?: boolean;
  onboarding_completed?: boolean;
  class_level?: number | null;
  medium?: string;
  school?: string | null;
  age?: number | null;
  religion?: string | null;
}

export interface ClientConfig {
  min_supported_version: string;
  quiz_security_mode: "assessed_app_only" | "practice_allowed";
  features: {
    rag_chat_enabled: boolean;
    parent_dashboard_enabled: boolean;
    notifications_enabled: boolean;
    progress_mastery_enabled: boolean;
  };
  limits: {
    daily_minutes_min: number;
    daily_minutes_max: number;
    max_block_minutes: number;
  };
  observance_catalog: Array<{
    id: string;
    name_bn: string;
    name_en: string;
    start_date: string;
    end_date: string;
  }>;
  assessed_quiz_banner?: {
    title_bn: string;
    title_en: string;
    body_bn: string;
    body_en: string;
  };
}

export type DayType = "school_day" | "holiday" | "blackout" | "exam_day";
export type TaskType = "study" | "revision" | "homework" | "quiz" | "broad_question";
export type TaskStatus = "pending" | "completed" | "skipped";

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
  task_type: TaskType;
  estimated_minutes: number;
  status: TaskStatus;
  guidelines?: string;
  book_title?: string;
  chapter_title?: string;
  printed_page_start?: number;
  printed_page_end?: number;
  chapter_part?: number; // e.g. 2
  chapter_total_parts?: number; // e.g. 3 (Standard 3 parts, max 4)
  pages_breakdown?: PageStudyBreakdown[];
  homework_tasks?: HomeworkTask[];
}

export interface UploadedStudyNote {
  id: string;
  task_id: string;
  task_title: string;
  subject: string;
  student_id: string;
  student_name: string;
  pages_covered: string;
  time_spent_seconds: number;
  text_note?: string;
  image_url?: string;
  created_at: string;
  parent_feedback?: string;
  is_pro: boolean;
  teacher_review?: {
    teacher_name: string;
    badge: string;
    comments: string;
    rating: number;
    reviewed_at: string;
  };
}

export interface PlanDay {
  date: string;
  day_type: DayType;
  planned_minutes: number;
  tasks: StudyTask[];
}

export interface TodayPayload {
  student_id: string;
  date: string;
  day_type: DayType;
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

export interface RevisionItem {
  id: string;
  concept_name: string;
  subject: string;
  chapter_name: string;
  box_index: number;
  due_date: string;
  mastery_state: "needs_practice" | "not_enough_data" | "mastered";
}

export interface QuizDefinition {
  id: string;
  title: string;
  subject: string;
  quiz_type: "daily" | "review" | "practice";
  mode: "practice" | "assessed";
  question_count: number;
}

export interface QuizOption {
  id: string;
  text: string;
}

export interface QuizItem {
  position: number;
  question_text: string;
  item_nonce: string;
  options: QuizOption[];
  has_more: boolean;
}

export interface QuizReviewItem {
  position: number;
  question_text: string;
  student_answer_id: string;
  correct_answer_id: string;
  is_correct: boolean;
  explanation: string;
  options: QuizOption[];
}

export interface QuizAttempt {
  attempt_id: string;
  deadline_at: string;
  attempt_token: string;
  current_item: QuizItem;
}

export interface BroadQuestionSubmission {
  id: string;
  text_answer?: string;
  image_url?: string;
  status: "pending_review" | "provisional_graded";
  score?: number;
  provisional_feedback?: string;
}

export interface ChatCitation {
  book_title: string;
  chapter_title: string;
  printed_page: number;
  snippet?: string;
}

export interface ChatMessage {
  id: string;
  sender: "user" | "assistant" | "system";
  text: string;
  citations?: ChatCitation[];
  timestamp: string;
  isStreaming?: boolean;
  retryMessageId?: string;
  isError?: boolean;
  writingFeedback?: any;
}

export interface StudySetup {
  student_id: string;
  subject?: string;
  school_day_minutes: number;
  holiday_minutes: number;
  study_window_start: string;
  study_window_end: string;
  rest_weekday: number;
  adaptive_mode: boolean;
  unavailable_blocks?: Array<{ day: number; start: string; end: string }>;
  blocked_observances?: string[];
  custom_blackouts?: Array<{ start: string; end: string; reason: string }>;
  version: number;
}

export interface AISuggestion {
  id: string;
  student_id: string;
  title: string;
  reason: string;
  suggested_minutes?: number;
  status: "pending" | "approved" | "declined" | "expired";
  created_at: string;
  expires_at?: string;
}

export interface AutoAdjustment {
  id: string;
  student_id: string;
  title: string;
  reason: string;
  applied_at: string;
  can_undo: boolean;
}

export interface StudentChangeRequest {
  id: string;
  student_id: string;
  subject?: string;
  requested_school_day_minutes?: number;
  requested_holiday_minutes?: number;
  reason: string;
  status: "pending" | "approved" | "declined";
  setup_version: number;
  created_at: string;
}

export interface ChildSummary {
  student_id: string;
  name: string;
  class_level: number;
  streak_days: number;
  today_minutes_spent: number;
  completion_rate: number;
  mastery_percentage: number;
}
