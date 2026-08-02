-- Demo Project Sessions table
-- Tracks user interactions with demo projects and allows 24-hour refresh cycle

CREATE TABLE IF NOT EXISTS demo_project_sessions (
  session_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  demo_project_id UUID NOT NULL REFERENCES demo_projects(demo_project_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  user_email TEXT,
  current_step INTEGER, -- Nullable - let project's natural state determine
  highest_completed_step INTEGER, -- Nullable - let project's natural state determine
  session_data JSONB, -- Store user-specific progress (PRD edits, epic changes, etc.)
  last_accessed_at TIMESTAMP DEFAULT NOW(),
  created_at TIMESTAMP DEFAULT NOW(),
  expires_at TIMESTAMP DEFAULT (NOW() + INTERVAL '24 hours'),
  is_active INTEGER DEFAULT 1
);

-- Index for faster lookups
CREATE INDEX IF NOT EXISTS idx_demo_sessions_user_demo ON demo_project_sessions(user_id, demo_project_id);
CREATE INDEX IF NOT EXISTS idx_demo_sessions_expiry ON demo_project_sessions(expires_at, is_active);
CREATE INDEX IF NOT EXISTS idx_demo_sessions_user_active ON demo_project_sessions(user_id, is_active);

-- Comments
COMMENT ON TABLE demo_project_sessions IS 'Tracks user sessions for demo projects with 24-hour refresh cycle';
COMMENT ON COLUMN demo_project_sessions.current_step IS 'User''s current step (nullable - project natural state determines display)';
COMMENT ON COLUMN demo_project_sessions.highest_completed_step IS 'Highest step completed by user (nullable - project natural state determines display)';
COMMENT ON COLUMN demo_project_sessions.session_data IS 'User-specific modifications during demo session';
COMMENT ON COLUMN demo_project_sessions.expires_at IS 'Session expires after 24 hours from creation';
