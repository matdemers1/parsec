-- What electricity costs each person, $/kWh, for the Stats page's print costs (PARSEC-P-20). Null = the US average
-- (domain/power.ts DEFAULT_POWER_RATE) until they set their own in Settings → Electricity.
alter table users add column power_rate double precision check (power_rate is null or (power_rate >= 0 and power_rate < 10));
