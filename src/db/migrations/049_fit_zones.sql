-- Fit zones: shrink part of a part (PARSEC: partial clearance fit).
-- Some parts mix male and female Technic features: 6055630's two pins printed too tight at 250% while its centre
-- hole fit. fit_scale shrinks the whole part, so a part can now list cylinders (in the STL's own axes, 1:1 mm) whose
-- vertices are drawn toward the cylinder's axis by `across`, length kept: [{axis, at:[u,v], from, to, r, across}].
alter table parts add column fit_zones jsonb;
