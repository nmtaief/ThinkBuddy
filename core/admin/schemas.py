"""Pydantic schemas for AI Tutor and RAG administrative management."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field


def mask_secret(secret: str | None) -> str | None:
    """Mask sensitive API keys, revealing only prefix and trailing 4 characters."""
    if not secret:
        return None
    trimmed = secret.strip()
    if len(trimmed) <= 8:
        return "********"
    prefix = trimmed[:4]
    suffix = trimmed[-4:]
    return f"{prefix}...****...{suffix}"


class AITutorConfigResponse(BaseModel):
    """Admin response for current AI Tutor & RAG configuration."""

    id: uuid.UUID
    llm_provider: str = Field(
        description="LLM provider: gemini, openai, anthropic, groq, ollama, custom"
    )
    has_api_key: bool = Field(description="Whether a valid LLM API key is configured")
    api_key_masked: str | None = Field(default=None, description="Masked API key for display")
    api_base: str | None = Field(
        default=None, description="Custom base URL for OpenAI-compatible or local inference"
    )
    primary_model: str = Field(
        description="Primary model identifier, e.g. gemini/gemini-1.5-flash or openai/gpt-4o-mini"
    )
    fallback_model: str = Field(description="Fallback model identifier when primary fails")
    temperature: float = Field(ge=0.0, le=2.0, description="Generation temperature (0.0 to 2.0)")
    system_prompt: str | None = Field(
        default=None, description="Custom system prompt instructions for Buddy"
    )
    embedding_provider: str = Field(
        description="Embedding provider: bge-m3, hosted, openai, gemini, mock"
    )
    has_embedding_api_key: bool = Field(description="Whether an embedding API key is configured")
    embedding_api_key_masked: str | None = Field(
        default=None, description="Masked embedding API key for display"
    )
    embedding_model: str = Field(
        description="Embedding model identifier, e.g. bge-m3, text-embedding-3-small"
    )
    embedding_dimensions: int = Field(description="Embedding vector dimensions")
    confidence_threshold: float = Field(
        ge=0.0, le=1.0, description="Minimum retrieval confidence score threshold"
    )
    max_chunks: int = Field(
        ge=1, le=10, description="Maximum number of authoritative chunks retrieved per prompt"
    )
    is_enabled: bool = Field(description="Whether AI Tutor Chat is enabled")
    created_at: datetime
    updated_at: datetime


class UpdateAITutorConfigRequest(BaseModel):
    """Admin request to update AI Tutor & RAG configuration."""

    llm_provider: str | None = Field(
        default=None, description="LLM provider: gemini, openai, anthropic, groq, ollama, custom"
    )
    api_key: str | None = Field(
        default=None, description="New LLM API key. If empty or None, keeps existing."
    )
    api_base: str | None = Field(default=None, description="Custom API base URL")
    primary_model: str | None = Field(default=None, description="Primary model identifier")
    fallback_model: str | None = Field(default=None, description="Fallback model identifier")
    temperature: float | None = Field(
        default=None, ge=0.0, le=2.0, description="Generation temperature"
    )
    system_prompt: str | None = Field(
        default=None, description="Custom persona instructions for Buddy"
    )
    embedding_provider: str | None = Field(
        default=None, description="Embedding provider: bge-m3, hosted, openai, gemini, mock"
    )
    embedding_api_key: str | None = Field(default=None, description="New embedding API key")
    embedding_model: str | None = Field(default=None, description="Embedding model identifier")
    embedding_dimensions: int | None = Field(
        default=None, ge=64, le=4096, description="Embedding vector dimensions"
    )
    confidence_threshold: float | None = Field(
        default=None, ge=0.0, le=1.0, description="Confidence threshold"
    )
    max_chunks: int | None = Field(default=None, ge=1, le=10, description="Max chunks to retrieve")
    is_enabled: bool | None = Field(default=None, description="Enable or disable AI Tutor")


class TestLLMRequest(BaseModel):
    """Admin test request to ping the LLM API."""

    prompt: str = Field(
        default="Say hello and introduce yourself as ThinkBuddy AI Tutor in one sentence in English and Bangla.",
        description="Prompt to send to the LLM",
    )
    provider: str | None = Field(default=None, description="Optional override provider")
    model: str | None = Field(default=None, description="Optional override model")
    api_key: str | None = Field(default=None, description="Optional override API key")
    api_base: str | None = Field(default=None, description="Optional override API base URL")


class TestLLMResponse(BaseModel):
    """Response from diagnostic LLM ping."""

    success: bool
    content: str
    tokens_in: int
    tokens_out: int
    latency_ms: int
    model_used: str
    error: str | None = None


class TestRAGRequest(BaseModel):
    """Admin test request to evaluate RAG retrieval for a curriculum query."""

    query: str = Field(
        ...,
        description="Query to test retrieval for (e.g. 'সালোকসংশ্লেষণ কি?' or 'What is photosynthesis?')",
    )
    class_level: str | None = Field(
        default=None, description="Optional class filter (e.g. 'Class 7')"
    )
    subject: str | None = Field(
        default=None, description="Optional subject filter (e.g. 'Science')"
    )
    limit: int = Field(default=4, ge=1, le=10, description="Max chunks to retrieve")


class RAGTestChunk(BaseModel):
    """Retrieved chunk summary for admin inspection."""

    chunk_id: str
    book_title: str
    chapter_title: str
    chapter_number: int | None
    printed_page: int
    pdf_page_index: int
    score: float
    snippet: str


class TestRAGResponse(BaseModel):
    """Response from diagnostic RAG search."""

    query: str
    confidence: float
    chunks: list[RAGTestChunk]
    latency_ms: int


class DriveStatusResponse(BaseModel):
    """Google Drive connect status for the Admin Panel."""

    configured: bool = Field(description="Whether GOOGLE_CLIENT_ID/SECRET are set on the server")
    connected: bool = Field(description="Whether the admin has connected their Google Drive")
    google_email: str | None = Field(default=None, description="Connected Google account email")
    folder_id: str | None = Field(
        default=None, description="ThinkBuddy Drive folder id, if created"
    )
    redirect_uri: str = Field(
        description="OAuth redirect URI that must be registered in Google Cloud"
    )


class DriveConnectResponse(BaseModel):
    """Response for initiating Google Drive OAuth."""

    configured: bool
    auth_url: str | None = Field(
        default=None, description="Google consent URL to redirect the admin to"
    )
    message: str | None = Field(
        default=None, description="Human-readable guidance when not configured"
    )


class DriveExportRequest(BaseModel):
    """Export one student's profile + insights to the admin's Google Drive."""

    student_id: uuid.UUID


class DriveExportResponse(BaseModel):
    """Result of a Drive export upload."""

    file_id: str | None
    name: str
    web_view_link: str | None
    student_id: uuid.UUID


class AdminUserListItem(BaseModel):
    """One row in the admin user list."""

    id: uuid.UUID
    display_name: str
    email: str | None
    role: str
    status: str
    locale: str
    class_level: int | None
    medium: str | None
    school: str | None
    age: int | None
    religion: str | None
    onboarding_completed: bool
    has_parental_consent: bool
    created_at: datetime
    updated_at: datetime


class AdminUserDetailResponse(AdminUserListItem):
    """Admin user detail with activity counters."""

    chat_sessions_count: int
    chat_messages_count: int
    quiz_attempts_count: int
    learning_signals_count: int
    has_insight_snapshot: bool
    drive_connected: bool


class ActivitySignalItem(BaseModel):
    id: uuid.UUID
    source: str
    concept_id: str | None
    weight: float
    at: datetime


class ActivityAuditItem(BaseModel):
    id: uuid.UUID
    action: str
    target_type: str
    target_id: str
    at: datetime


class ActivityChatSessionItem(BaseModel):
    id: uuid.UUID
    title: str
    subject: str | None
    created_at: datetime


class ActivityAttemptItem(BaseModel):
    id: uuid.UUID
    state: str
    mode: str
    score: float | None
    created_at: datetime
    started_at: datetime | None
    submitted_at: datetime | None


class UserActivityResponse(BaseModel):
    """Recent activity buckets for one user ("what is this user doing?")."""

    user_id: uuid.UUID
    learning_signals: list[ActivitySignalItem]
    audit_logs: list[ActivityAuditItem]
    chat_sessions: list[ActivityChatSessionItem]
    quiz_attempts: list[ActivityAttemptItem]


class AdminIssuesResponse(BaseModel):
    """Platform health counts + human-readable attention items."""

    total_users: int
    active_users: int
    inactive_users: int
    students_without_onboarding: int
    pending_deletions: int
    soft_deleted_users: int
    admins_count: int
    drive_connections_count: int
    attention_items: list[str]


class RagImportRequest(BaseModel):
    """Bulk-import rows into one RAG/curriculum table (admin panel data upload)."""

    table: str = Field(
        description="Target table: books|chapters|concepts|chunks|structural_chunks|book_topics"
    )
    mode: str = Field(
        default="upsert",
        description="upsert (insert or update by id) or replace (delete all rows first)",
    )
    rows: list[dict] = Field(default_factory=list, max_length=500)


class RagImportResponse(BaseModel):
    """Result of a RAG import call."""

    table: str
    mode: str
    count: int


class WeeklyReviewRequest(BaseModel):
    """Trigger weekly routine review for one student (or all when omitted)."""

    student_id: uuid.UUID | None = None


class AITutorStatsResponse(BaseModel):
    """Knowledge base and AI Tutor statistics."""

    total_books: int
    total_chapters: int
    total_chunks: int
    total_chat_sessions: int
    total_chat_messages: int
    active_llm_provider: str
    active_primary_model: str
    active_embedding_provider: str
    rag_chat_enabled: bool
