-- P-21 / T-21.3: a person's Bambu Lab account, linked by signing in to Bambu inside Parsec. Parsec keeps the tokens
-- Bambu hands back (sealed with PARSEC_SECRET_KEY, never returned by any route); the password is used for that one
-- request and never stored. One account per person for now.

create table bambu_accounts (
  id serial primary key,
  user_id uuid not null unique references users (id) on delete cascade,
  region text not null default 'global' check (region in ('global', 'cn')),
  -- The Bambu sign-in email: shown to its owner, masked to admins, and used to sign in again.
  email text not null,
  -- Bambu's user id; the cloud MQTT username is 'u_' || bambu_uid.
  bambu_uid text,
  access_token text not null,
  refresh_token text,
  -- Bambu's tokens last about 90 days and can't be refreshed (its refresh endpoint answers 401), so Parsec checks
  -- them, warns a week ahead, and asks the person to sign in again.
  expires_at timestamptz,
  status text not null default 'linked' check (status in ('linked', 'needs_signin', 'error')),
  last_error text,
  last_checked_at timestamptz,
  expiry_warned_at timestamptz,
  linked_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table diag_events add constraint diag_events_bambu_account foreign key (bambu_account_id) references bambu_accounts (id) on delete set null;
