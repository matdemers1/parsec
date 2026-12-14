-- Password reset links an admin makes for someone who can't sign in. Parsec sends no email, so the admin passes the
-- link on themselves. Like invites, only the token's hash is kept; a link works once, for a few days, and making a new
-- one for the same person retires the old one. (044 is taken by the `cloud` branch's bambu_accounts.)

create table password_resets (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  user_id uuid not null references users (id) on delete cascade,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  -- Set when a newer link for the same person replaced this one.
  revoked_at timestamptz
);
create index password_resets_user on password_resets (user_id, created_at desc);
