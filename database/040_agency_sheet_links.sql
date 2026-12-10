-- Who a code on the agency's sheet is in the app, remembered per company (for example sheet code 63 "Shiv Sharma" is the same person as VEL-110 "Shiv Kumar").
CREATE TABLE IF NOT EXISTS agency_sheet_links (
  business_head_id uuid NOT NULL REFERENCES business_heads(id),
  sheet_code text NOT NULL,
  employee_id uuid NOT NULL REFERENCES employees(id),
  created_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_head_id, sheet_code)
);
