import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import fs from 'node:fs';
import vm from 'node:vm';
function source(path) {
  return stripTypeScriptTypes(fs.readFileSync(new URL('../supabase/functions/'+path+'.ts',import.meta.url),'utf8'))
    .replace(/^import .*;$/gm,'').replaceAll('export function','function');
}
const admin=source('staff-admin-api/setup')+source('staff-admin-api/index');
const pay=source('payroll-api/index');
function sandbox(script,options={}) {
  let handler, mails=0, links=0;
  const stores=[{id:1,name:'A',brand_id:3},{id:2,name:'B',brand_id:3}];
  const staff={id:7,active:true,display_name:'QA',auth_user_id:null,
    staff_store_assignments:stores.map(s=>({store_id:s.id,active:true,role:'owner'}))};
  const approval={staff_id:7,state:'ready',expected_name:'QA',recipient:'test@example.invalid',
    expected_roles:{1:'owner',2:'owner'},expires_at:'2099-01-01',...options.approval};
  const shift={shift_date:'2026-12-01',store_id:1,scheduled_start:'10:00',scheduled_end:'11:00',
    clock_in:'2026-12-01T01:00:00Z',clock_out:'2026-12-01T02:00:00Z',hourly_wage_snapshot:1200};
  const db={
    store_memberships:stores.slice(0,options.one?1:2).map(s=>({store_id:s.id,role:options.role||'manager',active:true,user_id:'actor'})),
    staff_roster:[staff,{...staff,id:8}],stores,brands:[{id:3,company_id:10}],staff_setup_requests:[approval],
    staff_kiosk_credentials:[],staff_store_payslips:[],staff_store_assignments:staff.staff_store_assignments,
    work_shifts:[{...shift,roster_staff_id:7},{...shift,roster_staff_id:8}]
  };
  let mutation;
  const sb={auth:{getUser:async()=>({data:{user:{id:'actor'}}}),admin:{
    inviteUserByEmail:async email=>{
      assert.equal(email,'test@example.invalid');mails++;
      return options.fail?{error:{message:'Email address not authorized'}}:{data:{user:{id:'new-user',email}}};
    }}},
    from(name){
      let rows=db[name], change;
      return {
        select(){return this},order(){return this},gte(){return this},lt(){return this},neq(){return this},
        range(){return this},gt(k,v){rows=rows.filter(r=>r[k]>v);return this},
        in(k,v){rows=rows.filter(r=>v.includes(r[k]));return this},
        eq(k,v){if(k!=='company_id')rows=rows.filter(r=>typeof r[k]==='object'?JSON.stringify(r[k])===v:r[k]===v);return this},
        update(values){change=values;return this},
        single(){return this.maybeSingle()},
        maybeSingle(){return this.then(({data})=>({data:data[0]}))},
        then(resolve){if(change)rows.forEach(r=>Object.assign(r,change));return resolve({data:rows})}
      };
    },
    rpc:async(name,args)=>{
      if(name==='staff_pay_terms_for_month')return {data:[{staff_id:7,active:true,employment_type:'excluded',hourly_wage:0},
        {staff_id:8,active:true,employment_type:'part_time',hourly_wage:1200}]};
      assert.equal(name,'link_staff_invitation');links++;mutation=args;return {};
    }};
  vm.runInNewContext(script,{Deno:{env:{get(){}},serve:f=>handler=f},createClient:()=>sb,URL,Response,console});
  return {call:async body=>handler(new Request('https://example.invalid/?month=2026-12',body?
    {method:'POST',body:JSON.stringify(body)}:{})),result:()=>({mails,links,mutation})};
}
const delivery={action:'deliver_setup',staff_id:7};
for(const [settings,body] of [
  [{role:'staff'},delivery],[{one:true},delivery],[{approval:{state:'sending'}},delivery],
  [{approval:{expected_roles:{1:'owner',2:'manager'}}},delivery],[{approval:{expires_at:'2000-01-01'}},delivery],
  [{approval:{expected_name:'Other'}},delivery],[{},{...delivery,email:'other@example.invalid'}],
  [{},{...delivery,action:'invite',email:'other@example.invalid'}],
  [{},{action:'create',employment_type:'excluded',assignments:[{store_id:1,role:'staff'}]}]
]){
  const test=sandbox(admin,settings);
  assert.ok([400,403].includes((await test.call(body)).status));
  assert.equal(test.result().mails,0);assert.equal(test.result().links,0);
}
const test=sandbox(admin);
const list=await (await test.call()).json();
assert.equal(list.staff[0].setup_ready,true); assert.equal(list.staff[0].can_edit,false);
assert.ok(!JSON.stringify(list).includes('@'));
assert.equal((await test.call(delivery)).status,200);
assert.equal((await test.call(delivery)).status,403);
assert.equal(test.result().mails,1);assert.equal(test.result().links,1);
assert.equal(test.result().mutation.p_approved,true);
const blocked=sandbox(admin,{fail:true});
assert.equal((await blocked.call(delivery)).status,409);
assert.equal(blocked.result().links,0);
const data=await (await sandbox(pay).call()).json();
assert.equal(data.summary.actual_minutes,120);
assert.equal(data.summary.actual_pay,1200);
assert.equal(data.summary.scheduled_pay,1200);
assert.equal(data.staff[0].actual_pay,null);
assert.equal(data.staff[0].shifts[0].base_pay,null);
assert.equal(data.store_totals[0].people,1);
assert.equal(data.store_totals[0].estimate,1200);
console.log('Staff setup, role boundaries, mail failure, owner hours and pay checks passed');
