-- P-8: pinned plates and parts, and hand-edited layouts (PARSEC-T-8.2, PARSEC-T-8.3).

-- A pinned plate keeps its pieces and layout through re-plans, like a printing one. Editing a plate pins it.
alter table plates add column pinned boolean not null default false;
alter table plates add column edited_at timestamptz;

-- A pinned part stays on the plates it's on: any queued plate holding it is kept.
alter table parts add column pinned boolean not null default false;
