-- Running advances: money given to staff and taken back from salary. One row per movement; a person's balance is the sum of their rows.
-- amount is positive when the person owes more (opening balance, advance given, correction up) and negative when they owe less
-- (deducted from salary, correction down).
CREATE TABLE staff_advance_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees(id),
  entry_type text NOT NULL CHECK (entry_type IN ('opening', 'given', 'deducted', 'adjusted')),
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),
  entry_date date NOT NULL,
  payroll_period_id uuid REFERENCES payroll_periods(id),
  source_ref text,
  note text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_advance_entries_employee_idx ON staff_advance_entries (employee_id, entry_date, created_at);
-- A salary month takes the deduction from a person once.
CREATE UNIQUE INDEX staff_advance_deducted_once_idx ON staff_advance_entries (payroll_period_id, employee_id) WHERE entry_type = 'deducted';
