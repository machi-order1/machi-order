import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0";
import { faceAction } from "../attendance-kiosk-api/faces.ts";
import { MODEL } from "../attendance-kiosk-api/face-match.js";

const headers = {
  "Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type",
  "Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"
};
const reply = (body:unknown,status=200) => new Response(JSON.stringify(body),{status,headers});
const fail = (message:string,status:number) => reply({error:message},status);
const nameKey = (name:string) => name.normalize("NFKC").replace(/\s/g,"");
const day = 86400000;

Deno.serve(async req => {
  if (req.method==="OPTIONS") return new Response(null,{headers});
  if (req.method!=="POST") return fail("POSTが必要です",405);
  const base=Deno.env.get("SUPABASE_URL")!;
  const auth=req.headers.get("Authorization")||"";
  if (!auth.startsWith("Bearer ")) return fail("本人のアカウントでログインしてください",401);
  const sb=createClient(base,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
  try {
    const {data:{user},error:authError}=await sb.auth.getUser(auth.slice(7));
    if (authError || !user?.email_confirmed_at) return fail("メール確認済みの本人アカウントでログインしてください",401);
    const body=await req.json();
    if (body.action==="profile" || body.action==="enroll") {
      const store=Number(body.store_id);
      if (!Number.isSafeInteger(store)||store<1) return fail("勤務店舗を選択してください",400);
      const {data,error}=await sb.from("staff_store_assignments")
        .select("staff_id,staff_roster!inner(display_name,active,auth_user_id)")
        .eq("store_id",store).eq("active",true).eq("staff_roster.active",true)
        .eq("staff_roster.auth_user_id",user.id).maybeSingle();
      if (error) throw error;
      if (!data) return fail("この店舗の名簿と連携した個人アカウントでログインしてください",403);
      const {data:template,error:checkError}=await sb.from("staff_face_templates").select("staff_id").eq("staff_id",data.staff_id).eq("model",MODEL).maybeSingle();
      if (checkError) throw checkError;
      if (body.action==="profile") return reply({name:(data.staff_roster as any).display_name,enrolled:!!template});
      if (template) return fail("顔は登録済みです。再登録は店舗の打刻端末で行ってください",409);
      const result=await faceAction(sb,{action:"face_enroll",consent:body.consent,model:body.model,descriptors:body.descriptors},
        {store_id:store},data.staff_id,true);
      return reply(result,result.status||200);
    }
    if (!["pending","review","approve"].includes(body.action)) return fail("未対応の操作です",400);
    if (body.action!=="pending" && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(String(body.ticket))) return fail("申請リンクを確認してください",400);
    const {data:access,error:accessError}=await sb.from("store_memberships").select("store_id")
      .eq("user_id",user.id).eq("active",true).in("role",["manager","owner","admin"]);
    if (accessError) throw accessError;
    if (!access?.length) return fail("店舗の店長またはオーナーが確認してください",403);
    if (body.action==="pending") {
      const {data,error}=await sb.from("staff_join_requests").select("id,display_name,stores(name)")
        .in("store_id",access.map((x:any)=>x.store_id)).gt("created_at",new Date(Date.now()-7*day).toISOString())
        .order("created_at",{ascending:false});
      if (error) throw error;
      return reply({requests:data});
    }
    const {data:request,error:requestError}=await sb.from("staff_join_requests")
      .select("id,store_id,display_name,email,stores(name),sending_for").eq("id",body.ticket)
      .in("store_id",access.map((x:any)=>x.store_id)).gt("created_at",new Date(Date.now()-7*day).toISOString()).maybeSingle();
    if (requestError) throw requestError;
    if (!request) return fail("この店舗で確認できる申請がありません。期限は申請から7日です",404);
    const {data:rows,error:rosterError}=await sb.from("staff_store_assignments")
      .select("staff_id,staff_roster!inner(id,display_name,active,auth_user_id)").eq("store_id",request.store_id)
      .eq("role","staff").eq("active",true).eq("staff_roster.active",true);
    if (rosterError) throw rosterError;
    const matches=(rows||[]).map((x:any)=>x.staff_roster).filter((p:any)=>nameKey(p.display_name)===nameKey(request.display_name));
    const person=matches.length===1?matches[0]:null;
    const {data:roles,error:roleError}=person?await sb.from("staff_store_assignments").select("role").eq("staff_id",person.id).eq("active",true):{data:[],error:null};
    if (roleError) throw roleError;
    const eligible=!!person && !person.auth_user_id && roles?.length && roles.every((x:any)=>x.role==="staff");
    if (body.action==="review") return reply({name:request.display_name,email:request.email,store:(request.stores as any)?.name,
      eligible:!!eligible && !request.sending_for, linked:!!person?.auth_user_id, processing:!!request.sending_for});
    if (!eligible) return fail("未連携の一般スタッフの氏名・所属店舗を名簿で確認してください",409);
    const {data:claimed,error:claimError}=await sb.from("staff_join_requests").update({sending_for:person.id})
      .eq("id",request.id).is("sending_for",null).select("id").maybeSingle();
    if (claimError?.code==="23505" || !claimError && !claimed) return fail("このスタッフの招待は処理中です",409);
    if (claimError) throw claimError;
    // Reuse the roster's authorized invitation and atomic role-linking workflow.
    const response=await fetch(base+"/functions/v1/staff-admin-api",{method:"POST",headers:{Authorization:auth,
      apikey:Deno.env.get("SUPABASE_ANON_KEY")!,"Content-Type":"application/json"},
      body:JSON.stringify({action:"invite",staff_id:person.id,email:request.email,join_ticket:request.id})});
    const result=await response.json();
    if (!response.ok || !result.invite_sent) {
      // After an ambiguous send, keep the reservation for manager reconciliation.
      if (response.status<500 && !String(result.error).includes("メール送信後")) {
        const {error}=await sb.from("staff_join_requests").update({sending_for:null}).eq("id",request.id);
        if (error) throw error;
      }
      return fail(result.error||"招待結果を確認できませんでした。名簿を確認してください",response.ok?409:response.status);
    }
    const {error:clearError}=await sb.from("staff_join_requests").delete().eq("id",request.id);
    if (clearError) throw clearError;
    return reply({ok:true});
  } catch {
    return fail("処理結果を確認できませんでした。通信状況と名簿を確認してください",500);
  }
});
