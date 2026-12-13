import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.95.0';
import webpush from 'npm:web-push@3.6.7';
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
Deno.serve(async req=>{
  const key=req.headers.get('x-dispatch-key');
  if(req.method!=='POST'||!key||key.length!==72)return new Response(null,{status:401});
  const lease=crypto.randomUUID();
  const {data:jobs,error}=await db.rpc('claim_shift_push',{p_secret:key,p_lease:lease});
  if(error)return new Response(null,{status:error.message==='unauthorized'?401:503});
  if(!jobs?.length)return Response.json({count:0});
  const {data:keys,error:keyError}=await db.from('staff_talk_push_keys').select('public_key,private_key').eq('id',1).single();
  if(keyError)return new Response(null,{status:503});
  for(let i=0;i<jobs.length;i+=10){
    await Promise.all(jobs.slice(i,i+10).map(async (job:any)=>{
      let result='accepted';
      try {
        const u=new URL(job.subscription.endpoint);
        if(u.protocol!=='https:'||u.port||u.username||u.password||!['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com'].some(d=>u.hostname===d||u.hostname.endsWith('.'+d)))result='expired';
        else await webpush.sendNotification(job.subscription,JSON.stringify({store:job.store_id,type:job.notification_type,title:job.title,
          body:job.notification_type==='availability_submitted'?'提出内容を確認してください':job.body,notice:job.notice_id}),{
          TTL:job.notification_type==='shift_hour'||job.notification_type==='shift_evening'?300:3600,timeout:5000,
          vapidDetails:{subject:'https://machi-order.pages.dev',publicKey:keys.public_key,privateKey:keys.private_key}});
      }catch(e){result=[404,410].includes(e.statusCode)?'expired':'retry';}
      const finished=await db.rpc('finish_shift_push',{p_id:job.id,p_lease:lease,p_result:result});
      if(finished.error)throw Error('delivery update failed');
    }));
  }
  return Response.json({count:jobs.length});
});
