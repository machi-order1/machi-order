-- Run inside a test transaction. Uses the existing store IDs for the foreign key only.
begin;
do $test$
declare
  test_id uuid:=gen_random_uuid();
  key uuid:=gen_random_uuid();
  response jsonb;
begin
  response:=public.kitchen_device_test(1,test_id,'start',key);
  assert response->>'state'='waiting' and response->>'expires_at' is not null;
  assert public.kitchen_device_test(2,test_id,'status')->>'state'='expired';
  assert public.kitchen_device_test(1,test_id,'send')->>'state'='sent';
  assert public.kitchen_device_test(1,test_id,'send')->>'state'='sent';
  assert public.kitchen_device_test(1,test_id,'receive',key)->>'state'='received';
  assert public.kitchen_device_test(1,test_id,'heard',key)->>'state'='heard';
  assert public.kitchen_device_test(1,test_id,'send')->>'state'='heard';
  assert public.kitchen_device_test(1,test_id,'close',key)->>'state'='heard';
  test_id:=gen_random_uuid();
  perform public.kitchen_device_test(2,test_id,'start',key);
  perform public.kitchen_device_test(2,test_id,'send');
  perform public.kitchen_device_test(2,test_id,'receive',key);
  assert public.kitchen_device_test(2,test_id,'silent',key)->>'state'='silent';
  test_id:=gen_random_uuid();
  perform public.kitchen_device_test(1,test_id,'start',key);
  assert public.kitchen_device_test(1,test_id,'close',key)->>'state'='closed';
  assert public.kitchen_device_test(1,test_id,'send')->>'state'='closed';
  update public.kitchen_device_tests set expires_at=now()-interval '1 second' where id=test_id;
  assert public.kitchen_device_test(1,test_id,'status')->>'state'='expired';
end;
$test$;
rollback;
