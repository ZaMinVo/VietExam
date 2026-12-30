-- Quay lui ba migration relay. XÓA mọi phiên thi và bài đang giữ. Chỉ chạy khi chủ dự án duyệt,
-- sau khi không còn buổi thi nào. Chạy bằng postgres. pg_cron được giữ lại.
begin;
select cron.unschedule('relay-sweep') where exists (select 1 from cron.job where jobname = 'relay-sweep');
drop schema if exists relay cascade;
drop owned by relay_owner;
drop role if exists relay_fn;
drop role if exists relay_owner;
delete from supabase_migrations.schema_migrations where version in ('20261230000001', '20261230000002', '20261230000003');
commit;
