-- "Forgot your password?" (PARSEC-T-46.2). Parsec sends no email, so asking tells the admins, who check it's really the
-- person and hand them a reset link, or take off the authenticator they lost. Only an account's own request is kept: an
-- address without one leaves nothing behind, and the form answers the same either way.

create table signin_help (
  id bigserial primary key,
  user_id uuid not null references users (id) on delete cascade,
  kind text not null check (kind in ('password', 'phone')),
  asked_at timestamptz not null default now(),
  -- Set when it's dealt with: a link was made, the authenticator removed, they got in by themselves, or an admin closed it.
  settled_at timestamptz,
  settled_by uuid references users (id) on delete set null
);
-- One open request of a kind for each person, however often they ask.
create unique index signin_help_open on signin_help (user_id, kind) where settled_at is null;
