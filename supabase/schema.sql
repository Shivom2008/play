-- Run once in Supabase SQL Editor. Safe to run again.
-- PlayCircuit uses a PRIVATE schema over a server-side Postgres connection.
BEGIN;
CREATE SCHEMA IF NOT EXISTS playcircuit;
REVOKE ALL ON SCHEMA playcircuit FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS playcircuit.accounts (
 id text PRIMARY KEY, name text NOT NULL, username text NOT NULL UNIQUE,
 email text NOT NULL UNIQUE, salt text NOT NULL, password_hash text NOT NULL,
 created_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS playcircuit.sessions (
 token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES playcircuit.accounts(id) ON DELETE CASCADE,
 expires bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS pc_sessions_expires ON playcircuit.sessions(expires);
CREATE TABLE IF NOT EXISTS playcircuit.otp_challenges (
 id text PRIMARY KEY, email text NOT NULL UNIQUE, data jsonb NOT NULL,
 kind text NOT NULL CHECK (kind IN ('signup','login')), remember boolean NOT NULL,
 deadline bigint NOT NULL, code_hash text NOT NULL, expires bigint NOT NULL,
 resend_at bigint NOT NULL, attempts integer NOT NULL DEFAULT 0,
 resends integer NOT NULL DEFAULT 0, busy boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS pc_otp_deadline ON playcircuit.otp_challenges(deadline);
CREATE TABLE IF NOT EXISTS playcircuit.rate_limits (
 key text PRIMARY KEY, count integer NOT NULL, ends_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS pc_limits_ends ON playcircuit.rate_limits(ends_at);
CREATE TABLE IF NOT EXISTS playcircuit.bookings (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES playcircuit.accounts(id),
 venue_id text NOT NULL, venue_name text NOT NULL, city text NOT NULL,
 sport text NOT NULL, date text NOT NULL, slots text NOT NULL,
 price_paise integer NOT NULL CHECK (price_paise>=0),
 status text NOT NULL CHECK(status IN ('requested','confirmed_offline','creating','pending','paid','review','refund_pending','cancelled','expired')),
 link_id text, link_url text, payment_id text, refund_id text, refund_paise integer, fee_paise integer,
 created_at bigint NOT NULL, expires bigint NOT NULL DEFAULT 0,
 booking_method text NOT NULL DEFAULT 'online' CHECK (booking_method IN ('request','offline','online')),
 price_confirmed integer NOT NULL DEFAULT 1 CHECK (price_confirmed IN (0,1)),
 processing_token text, processing_until bigint NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pc_booking_user ON playcircuit.bookings(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pc_booking_status ON playcircuit.bookings(status,expires);
CREATE INDEX IF NOT EXISTS pc_booking_user_venue_date ON playcircuit.bookings(user_id,venue_id,date);
CREATE TABLE IF NOT EXISTS playcircuit.booked_slots (
 venue_id text NOT NULL, date text NOT NULL, slot text NOT NULL,
 booking_id text NOT NULL REFERENCES playcircuit.bookings(id) ON DELETE CASCADE,
 PRIMARY KEY(venue_id,date,slot)
);
CREATE INDEX IF NOT EXISTS pc_slot_booking ON playcircuit.booked_slots(booking_id);
CREATE TABLE IF NOT EXISTS playcircuit.listing_requests (
 id text PRIMARY KEY,user_id text NOT NULL REFERENCES playcircuit.accounts(id),
 details text NOT NULL,created_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS playcircuit.game_joins (
 game_id text NOT NULL,user_id text NOT NULL REFERENCES playcircuit.accounts(id),
 PRIMARY KEY(game_id,user_id)
);
CREATE TABLE IF NOT EXISTS playcircuit.game_locks (game_id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS playcircuit.admin_booking_actions (
 id text PRIMARY KEY,booking_id text NOT NULL REFERENCES playcircuit.bookings(id),
 admin_id text NOT NULL REFERENCES playcircuit.accounts(id),action text NOT NULL,
 details text NOT NULL,created_at bigint NOT NULL
);
-- No client-facing SQL or Data API access. The database owner can access through
-- the secure server-only DATABASE_URL; RLS denies unprivileged clients.
ALTER TABLE playcircuit.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE playcircuit.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE playcircuit.otp_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE playcircuit.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE playcircuit.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE playcircuit.booked_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE playcircuit.listing_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE playcircuit.game_joins ENABLE ROW LEVEL SECURITY;
ALTER TABLE playcircuit.game_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE playcircuit.admin_booking_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA playcircuit FROM PUBLIC, anon, authenticated;
ALTER TABLE playcircuit.listing_requests
 ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','approved','rejected')),
 ADD COLUMN IF NOT EXISTS reviewed_by text REFERENCES playcircuit.accounts(id),
 ADD COLUMN IF NOT EXISTS reviewed_at bigint,
 ADD COLUMN IF NOT EXISTS review_note text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS pc_listing_review ON playcircuit.listing_requests(review_status,created_at DESC);
ALTER TABLE playcircuit.listing_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON playcircuit.listing_requests FROM PUBLIC, anon, authenticated;
COMMIT;
