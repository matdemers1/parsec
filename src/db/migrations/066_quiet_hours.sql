-- Quiet hours (PARSEC-T-46.1): {"from": 1380, "to": 420, "through": ["failed"]}, in minutes after midnight where that
-- person is (users.hands_on.tz). Null is off, which it is for everyone until they turn it on.
alter table alert_settings add column quiet jsonb;

-- Each browser or phone picks what it hears about, starting from what its owner had picked for all of them.
alter table push_subscriptions add column channels jsonb not null default '{"errors": true, "failed": true, "finished": true}';
update push_subscriptions p set channels = s.web from alert_settings s where s.user_id = p.user_id;

-- What arrived during someone's quiet hours, sent as one message when they end.
create table held_alerts (
  id bigserial primary key,
  user_id uuid not null references users (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  link text not null,
  created_at timestamptz not null default now()
);
create index held_alerts_user on held_alerts (user_id);

-- What last used an API token ("HomeAssistant/2026.12"), so Settings can say which one is Home Assistant's.
alter table api_tokens add column last_agent text;
