-- Appearance preferences are owned by the account under the existing user_settings RLS policies.
alter table public.user_settings
  add column if not exists color_palette jsonb,
  drop constraint if exists user_settings_color_palette_valid,
  add constraint user_settings_color_palette_valid check (
    color_palette is null or (jsonb_typeof(color_palette) = 'object' and pg_column_size(color_palette) <= 65536)
  );
