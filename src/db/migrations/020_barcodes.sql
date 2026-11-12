-- P-14 (PARSEC-T-14.2): scanning a box's barcode adds a spool. Nothing assumes what a maker's barcode holds: the first
-- scan of one asks what it is (filament and net grams), and Parsec remembers it per user.
create table barcodes (
  owner_id uuid not null references users (id) on delete cascade,
  -- As read, trimmed; a 12-digit UPC-A is kept as its 13-digit EAN form so either reading finds it.
  text text not null,
  -- The symbology the scanner reported (EAN-13, QR Code, ...), for the record.
  format text not null default '',
  code text not null references filaments (code),
  grams double precision not null check (grams > 0),
  created_at timestamptz not null default now(),
  primary key (owner_id, text)
);

alter table spools add column barcode text;
