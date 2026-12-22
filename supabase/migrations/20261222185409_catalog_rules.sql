-- Справочники (#10): правила, которых не хватало экрану.

-- Одна и та же локация (город, бренд, адрес без учёта регистра и пробелов по краям) — одна запись.
create unique index locations_unique_address
on public.locations (city_id, brand_id, lower(btrim(address)));

-- Локацию с заданиями нельзя перенести в другой город или бренд: задания, куратор и агент
-- остались бы в прежнем городе, а аналитика смешала бы города и бренды.
create function public.locations_keep_identity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.city_id <> old.city_id or new.brand_id <> old.brand_id)
     and exists (select 1 from public.assignments a where a.location_id = new.id) then
    raise exception 'У локации есть задания: город и бренд менять нельзя'
      using errcode = '23514', hint = 'location_has_tasks';
  end if;
  return new;
end $$;

revoke execute on function public.locations_keep_identity() from public, anon, authenticated;

create trigger locations_keep_identity before update of city_id, brand_id on public.locations
for each row execute function public.locations_keep_identity();
