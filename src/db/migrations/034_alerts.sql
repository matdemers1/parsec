-- Alerts (PARSEC-T-17.6): where each person wants to hear about printer errors, failed or stopped prints and finished
-- ones. Bark (their own Bark server URL, which carries the device key, sealed like printer access codes) and browser
-- notifications (Web Push subscriptions, one per browser or phone).
create table alert_settings (
  user_id uuid primary key references users (id) on delete cascade,
  bark_url text,
  bark jsonb not null default '{"errors": true, "failed": true, "finished": false}',
  web jsonb not null default '{"errors": true, "failed": true, "finished": true}',
  updated_at timestamptz not null default now()
);

create table push_subscriptions (
  id bigserial primary key,
  user_id uuid not null references users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  label text not null default '',
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);

-- The server's own Web Push keys, made once (the private key sealed with the app's secret key).
create table app_keys (
  name text primary key,
  value text not null,
  created_at timestamptz not null default now()
);
