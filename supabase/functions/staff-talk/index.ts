import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0";
import webpush from "npm:web-push@3.6.7";

const headers = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type","Cache-Control":"no-store"};
const reply = (data:unknown,status=200)=>Response.json(data,{status,headers});
const url=Deno.env.get("SUPABASE_URL")!;
const admin=createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
async function pushKeys(){
  const table=admin.from("staff_talk_push_keys");
  let {data,error}=await table.select("*").eq("id",1).maybeSingle();
  if(error)throw error;
  if(!data){
    const keys=webpush.generateVAPIDKeys();
    const saved=await table.insert({id:1,public_key:keys.publicKey,private_key:keys.privateKey});
    if(saved.error && saved.error.code!=="23505")throw saved.error;
    ({data,error}=await table.select("*").eq("id",1).single());
    if(error)throw error;
  }
  return data;
}
function validEndpoint(value:string){
  try{
    const u=new URL(value);
    return u.protocol==="https:" && !u.port && !u.username && !u.password &&
      ["web.push.apple.com","fcm.googleapis.com","updates.push.services.mozilla.com"].some(d=>u.hostname===d||u.hostname.endsWith("."+d));
  }catch{return false;}
}
async function notify(store:number,me:string,peer:string|null){
  let q=admin.from("store_memberships").select("user_id").eq("store_id",store).eq("active",true).neq("user_id",me);
  if(peer)q=q.eq("user_id",peer);
  const members=await q;if(members.error)throw members.error;
  const ids=members.data.map(x=>x.user_id);if(!ids.length)return false;
  const devices=await admin.from("staff_talk_devices").select("*").in("owner_id",ids);
  if(devices.error)throw devices.error;
  if(!devices.data.length)return true;
  const keys=await pushKeys();
  let missing = new Set(devices.data.map(d=>d.owner_id)).size < ids.length;
  await Promise.all(devices.data.map(async d=>{
    try{await webpush.sendNotification(d.subscription,JSON.stringify({store}),{TTL:900,timeout:5000,vapidDetails:{subject:"https://machi-order.pages.dev",publicKey:keys.public_key,privateKey:keys.private_key}});}
    catch(e){if([404,410].includes(e.statusCode)){missing=true;await admin.from("staff_talk_devices").delete().eq("endpoint",d.endpoint).eq("owner_id",d.owner_id);}else throw e;}
  }));
  return missing;
}
Deno.serve(async req=>{
  if(req.method==="OPTIONS")return new Response(null,{headers});
  if(req.method!=="POST")return reply({error:"POSTのみ"},405);
  const authorization=req.headers.get("Authorization")||"";
  const actor=createClient(url,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:authorization}}});
  const {data:{user}}=await actor.auth.getUser(authorization.replace(/^Bearer /i,""));
  if(!user)return reply({error:"ログインしてください"},401);
  try{
    const {store,action,data={}}=await req.json();
    if (["notice_state","notice_set","notice_read","notice_test"].includes(action)) {
      const member=await admin.from("store_memberships").select("role").eq("store_id",store).eq("user_id",user.id).eq("active",true).maybeSingle();
      if (!member.data) return reply({error:"所属店舗を選んでください"},403);
      const manager=["manager","owner","admin"].includes(member.data.role);
      if(action==="notice_set"){
        if(!manager || typeof data.evening!=="boolean")return reply({error:"店長権限が必要です"},403);
        const saved=await admin.rpc("set_shift_notice_mode",{p_store:store,p_actor:user.id,p_person:data.person,p_evening:data.evening});
        if(saved.error)return reply({error:"スタッフの所属を確認してください"},400);
        return reply(true);
      }
      if(action==="notice_read"){
        const saved=await admin.from("staff_notifications").update({status:"read",read_at:new Date().toISOString()}).eq("id",data.id).eq("user_id",user.id).eq("store_id",store).eq("status","unread");
        if(saved.error)throw saved.error;
        return reply(true);
      }
      const registered=data.endpoint ? await admin.from("staff_talk_devices").select("owner_id").eq("owner_id",user.id).eq("endpoint",data.endpoint).maybeSingle():{data:null};
      if(action==="notice_test"){
        if(!registered.data)return reply({error:"この端末の通知を先に登録してください"},400);
        const device=await admin.from("staff_talk_devices").select("subscription").eq("owner_id",user.id).eq("endpoint",data.endpoint).single();
        if(device.error)throw device.error;
        const keys=await pushKeys();
        try{await webpush.sendNotification(device.data.subscription,JSON.stringify({type:"push_test",store,title:"テスト通知",body:"この端末で勤務のお知らせを受け取れます"}),{TTL:120,timeout:5000,vapidDetails:{subject:"https://machi-order.pages.dev",publicKey:keys.public_key,privateKey:keys.private_key}});}
        catch(e){if([404,410].includes(e.statusCode)){await admin.from("staff_talk_devices").delete().eq("owner_id",user.id).eq("endpoint",data.endpoint);return reply({error:"端末の通知をもう一度登録してください"},409);}throw e;}
        return reply(true);
      }
      const [notes,people]=await Promise.all([admin.from("staff_notifications").select("id,title,body,status,notification_type,created_at").eq("user_id",user.id).eq("store_id",store).neq("status","cancelled").order("id",{ascending:false}).limit(100),
        admin.rpc("shift_notice_people",{p_store:store})]);
      if(notes.error||people.error)throw notes.error||people.error;
      return reply({registered:Boolean(registered.data),manager,notes:notes.data,people:people.data.filter((p:any)=>manager||p.uid===user.id).map((p:any)=>({person:p.person,name:p.name,registered:p.registered,linked:Boolean(p.uid),evening:p.evening}))});
    }
    if(["push_key","subscribe"].includes(action)){
      const membership=await admin.from("store_memberships").select("user_id").eq("user_id",user.id).eq("store_id",store).eq("active",true).maybeSingle();
      if(!membership.data)return reply({error:"所属店舗を選んでください"},403);
      if(action==="push_key")return reply((await pushKeys()).public_key);
      const s=data.subscription;
      if(!validEndpoint(s?.endpoint)||!s.keys?.p256dh||!s.keys?.auth)return reply({error:"通知の登録情報を確認してください"},400);
      const saved=await admin.from("staff_talk_devices").upsert({endpoint:s.endpoint,owner_id:user.id,subscription:{endpoint:s.endpoint,keys:s.keys}});
      if(saved.error)throw saved.error;
      return reply(true);
    }
    const result=await actor.rpc("staff_talk_action",{p_store:store,p_action:action,p_data:data});
    if(result.error)return reply({error:result.error.message},400);
    if(action==="send"&&result.data.created){
      try{if(await notify(store,user.id,data.peer||null))return reply({...result.data,unregistered_device:true});}catch{return reply({...result.data,notification_warning:true});}
    }
    return reply(result.data);
  }catch{return reply({error:"通信に失敗しました。再度お試しください"},500);}
});
