-- The guided New project flow: a project being set up is a hidden draft (not listed, not public) until it's created;
-- cancelling deletes it. Parts keep the colour their source file gave them, so filaments can be set per file colour.
alter table projects add column setup boolean not null default false;
alter table parts add column source_colour text;
