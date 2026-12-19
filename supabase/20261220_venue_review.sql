-- PlayCircuit: add persistent moderation fields for existing and new venue requests.
-- Run once (safe to run again) in your existing Supabase SQL Editor before deploying.
BEGIN;
ALTER TABLE playcircuit.listing_requests
 ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','approved','rejected')),
 ADD COLUMN IF NOT EXISTS reviewed_by text REFERENCES playcircuit.accounts(id),
 ADD COLUMN IF NOT EXISTS reviewed_at bigint,
 ADD COLUMN IF NOT EXISTS review_note text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS pc_listing_review ON playcircuit.listing_requests(review_status,created_at DESC);
ALTER TABLE playcircuit.listing_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON playcircuit.listing_requests FROM PUBLIC, anon, authenticated;
COMMIT;
