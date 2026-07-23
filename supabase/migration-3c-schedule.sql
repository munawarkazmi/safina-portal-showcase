-- Migration 3c: schedule the daily billing job.
-- BEFORE running this: Supabase Dashboard -> Database -> Extensions ->
-- search "pg_cron" -> Enable.
-- Then run this file.

select cron.schedule('safina-daily-billing', '10 0 * * *', 'select public.daily_billing()');
