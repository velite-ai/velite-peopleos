-- When the salary inputs, the month's holidays or its paid-days table were last changed.
-- Compared with calculated_at so the app can say "press Calculate again" instead of approving old figures.
ALTER TABLE payroll_periods ADD COLUMN IF NOT EXISTS inputs_changed_at timestamptz;
