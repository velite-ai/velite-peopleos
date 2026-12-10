-- The agency's salary sheet (Healthcare, Pharmaceuticals) attached to one salary month. Approving the month sets each person's saved salary to the
-- sheet's figures, head by head (CLAUDE.md section 55). Only the figures read from the PDF are kept, not the file itself.
CREATE TABLE IF NOT EXISTS payroll_agency_sheets (
  payroll_period_id uuid PRIMARY KEY REFERENCES payroll_periods(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  file_sha256 text NOT NULL,
  rows jsonb NOT NULL,
  links jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  uploaded_by uuid REFERENCES users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
