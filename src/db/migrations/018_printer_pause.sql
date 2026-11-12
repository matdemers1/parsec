-- A printer can sit out a project without leaving it (PARSEC-T-13.2): its printed and printing plates stay where they
-- are, and new plates are planned onto the project's other printers. One printer can then work through one project
-- while another works through a second.
alter table project_printers add column paused boolean not null default false;
