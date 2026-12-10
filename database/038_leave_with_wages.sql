-- Leave with Wages (LWW): days typed per person and salary month in Salary inputs (CLAUDE.md section 53).
-- The amount is worked out in the salary run (days x monthly basic / days in the month) and added to gross pay as the line LWW_PAY.
ALTER TABLE payroll_inputs ADD COLUMN IF NOT EXISTS lww_days numeric(5,2) NOT NULL DEFAULT 0 CHECK (lww_days >= 0 AND lww_days <= 31);
