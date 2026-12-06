-- A paid-days table typed for one salary month (Salary inputs): from this many days present, this many Sundays and holidays are granted.
-- [{ "from": 0, "sundays": 0, "holidays": 0 }, { "from": 7, "sundays": 1, "holidays": 0 }, ...], sorted by "from".
-- NULL = the automatic table worked out from the month's working days (migration 029 / lib/paid-days-rules.ts).
ALTER TABLE payroll_periods ADD COLUMN paid_days_table jsonb;
