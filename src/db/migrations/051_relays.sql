-- Parsec relays (PARSEC-T-23.4): a small program on the customer's own network that holds their printers' access codes,
-- talks to the printers over the LAN, and keeps one outbound WebSocket to Parsec. Parsec never stores an access code
-- for a relay printer, and never dials the customer's network.

-- A relay, paired to one account. `token_hash` is its secret, shown to the relay once when it pairs.
create table relays (
  id serial primary key,
  owner_id uuid not null references users (id) on delete cascade,
  name text not null,
  prefix text not null,
  token_hash text not null unique,
  -- What the relay said about itself the last time it connected: its version, and the printers it can reach
  -- (serial, model and name only).
  version text,
  printers jsonb not null default '[]',
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);
create index relays_owner on relays (owner_id) where revoked_at is null;

-- One-time pairing codes, made in Settings and typed into the relay. Kept as a hash; good for 15 minutes.
create table relay_pairings (
  id serial primary key,
  user_id uuid not null references users (id) on delete cascade,
  code_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  relay_id int references relays (id) on delete set null,
  created_at timestamptz not null default now()
);

-- A printer watched through a relay: which relay, and which of the printers it reaches.
create table printer_relay (
  printer_id int primary key references printers (id) on delete cascade,
  relay_id int not null references relays (id) on delete cascade,
  serial text not null,
  attached_at timestamptz not null default now(),
  unique (relay_id, serial)
);

alter table printers drop constraint printers_connection_check;
alter table printers add constraint printers_connection_check check (connection in ('none', 'lan', 'cloud', 'relay'));
