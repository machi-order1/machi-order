create table staff_focus.rotation (
 store_id bigint primary key, messages text[] not null, revision bigint not null,
 editor uuid not null, updated_at timestamptz not null
);
alter table staff_focus.rotation enable row level security;
revoke all on staff_focus.rotation from public,anon,authenticated;
create function staff_focus.settings(p_store bigint,p_day date,p_text text,p_messages text[],p_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare state jsonb; r staff_focus.rotation;
begin
 state:=staff_focus.today(p_store,p_day,null);
 if p_messages is not null or p_text is not null then
   if not (state->>'writable')::boolean then raise insufficient_privilege; end if;
   if p_messages is not null and p_text is not null then raise invalid_parameter_value; end if;
   if p_messages is not null and (
     cardinality(p_messages) not between 2 and 30 or array_ndims(p_messages)<>1
     or exists (select 1 from unnest(p_messages) x where x is null or length(x)>26 or btrim(x,' 　')='' or x ~ '[[:cntrl:]]')
     or cardinality(p_messages)<>(select count(distinct btrim(x,' 　')) from unnest(p_messages) x)
   ) then raise invalid_parameter_value; end if;
   insert into staff_focus.rotation values(p_store,'{}',0,auth.uid(),now()) on conflict do nothing;
   update staff_focus.rotation set messages=coalesce(p_messages,messages),revision=revision+1,editor=auth.uid(),updated_at=now()
   where store_id=p_store and revision=p_revision returning * into r;
   if not found then raise exception 'focus_changed'; end if;
   state:=staff_focus.today(p_store,p_day,p_text);
 else
   select * into r from staff_focus.rotation where store_id=p_store;
 end if;
 return state || jsonb_build_object('revision',coalesce(r.revision,0),'messages',r.messages);
end $$;
create function public.staff_focus_settings(p_store bigint,p_day date,p_text text default null,p_messages text[] default null,p_revision bigint default null)
returns jsonb language sql security invoker set search_path='' as $$
 select staff_focus.settings(p_store,p_day,p_text,p_messages,p_revision)
$$;
revoke all on function staff_focus.settings(bigint,date,text,text[],bigint), public.staff_focus_settings(bigint,date,text,text[],bigint) from public,anon,authenticated;
grant execute on function staff_focus.settings(bigint,date,text,text[],bigint), public.staff_focus_settings(bigint,date,text,text[],bigint) to authenticated;
