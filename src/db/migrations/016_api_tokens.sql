-- P-12: personal API tokens (PARSEC-T-12.1) and where an import's models came from (PARSEC-T-12.2).

-- A token acts as its user, through the same project roles. Only a hash is kept; the prefix is shown so the owner can
-- tell tokens apart. 'read' tokens can only read; neither kind reaches passwords, tokens, invites, members or LAN codes.
create table api_tokens (
  id serial primary key,
  user_id uuid not null references users (id) on delete cascade,
  name text not null,
  prefix text not null,
  token_hash text not null unique,
  scope text not null check (scope in ('read', 'write')),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz
);
create index api_tokens_user on api_tokens (user_id);

-- { url, title, designer, license } for models from a site such as MakerWorld; null for plain uploads.
alter table imports add column source jsonb;
