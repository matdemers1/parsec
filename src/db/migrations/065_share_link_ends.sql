-- A drop-off link can end by itself (PARSEC-T-45.3). Links made before this keep going until they're turned off.
alter table share_links add column ends_at timestamptz;
