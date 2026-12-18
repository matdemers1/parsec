-- P-22: any filament, any nozzle, multi-colour prints (PARSEC-P-22).

-- A project prints in any filament line Bambu Studio has (T-22.2): 'pla-basic', 'petg-hf' or a line's slug
-- ('bambu-pla-matte', 'generic-petg'). The app checks it against the slicer's catalogue.
alter table projects drop constraint if exists projects_material_check;

-- Colours people add themselves (T-22.2): only PLA Basic and PETG HF come with Bambu's list. Bambu's rows have no owner.
alter table filaments add column owner_id uuid references users (id) on delete cascade;
-- What a kilogram of it costs, for the print cost when it isn't Bambu's list price.
alter table filaments add column cost_per_kg numeric(8, 2) check (cost_per_kg >= 0);
create index filaments_material on filaments (material, owner_id);

-- What a printer's nozzle is made of (T-22.3), as the printer reports it: fibre-filled filaments need hardened steel.
-- Null until someone (or the printer) says.
alter table printers add column nozzle_type text check (nozzle_type in ('stainless_steel', 'hardened_steel', 'tungsten_carbide'));

-- Multi-colour parts (T-22.4): a filament per slot, slot 1 being filament_code, and the colour the file gave each slot.
-- `paint` is the file of painted triangles kept beside the part's STL. All null for a one-colour part.
alter table parts add column palette text[];
alter table parts add column source_palette text[];
alter table parts add column paint text;

-- Multi-filament plates (T-22.5): every slot in order (slot 1 = filament_code) and the grams each takes. Null on a
-- one-colour plate, which is every plate planned before this.
alter table plates add column filaments text[];
alter table plates add column filament_grams double precision[];
-- Grams per slot when a part prints in more than one filament.
alter table part_slices add column grams_each double precision[];
