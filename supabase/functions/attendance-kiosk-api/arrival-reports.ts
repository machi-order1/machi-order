const reports = "attendance_trial_arrival_reports";
const uuid = (x: unknown) => typeof x === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);

export async function submitArrivalReport(sb: any, b: any, device: any) {
  const name = typeof b.reported_name === "string" ? b.reported_name.trim() : "";
  const timestamp = Date.parse(b.device_time);
  if (!uuid(b.id) || b.device_id !== device.id || !name || name.length > 60 ||
      typeof b.device_time !== "string" || !Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString() !== b.device_time) {
    return {status:400, body:{error:"端末・名前・申告時刻を確認してください"}};
  }
  const record = { id:b.id, device_id:device.id, store_id:device.store_id, reported_name:name, device_time:b.device_time };
  const {error} = await sb.from(reports).insert(record);
  if (error && error.code !== "23505") throw error;
  // A response can be lost after commit. Only acknowledge the original payload.
  const {data, error:readError} = await sb.from(reports).select("id,reported_name,device_time")
    .eq("id",b.id).eq("device_id",device.id).eq("store_id",device.store_id).maybeSingle();
  if (readError) throw readError;
  if (!data || data.reported_name !== name || Date.parse(data.device_time) !== timestamp)
    return {status:409,body:{error:"受付番号を確認できません。店長にお知らせください"}};
  return {status:200, body:{received_id:data.id}};
}

export async function manageArrivalReports(sb: any, b: any, userId: string, storeIds: number[]) {
  if (b.action === "arrival_report_review") {
    if (!uuid(b.id)) return {status:400,body:{error:"申告を選んでください"}};
    const {data,error} = await sb.from(reports).update({reviewed_at:new Date().toISOString(),reviewed_by:userId})
      .eq("id",b.id).in("store_id",storeIds).is("reviewed_at",null).select("id").maybeSingle();
    if (error) throw error;
    if (!data) return {status:409,body:{error:"履歴を更新して確認してください"}};
    return {status:200,body:{reviewed_id:data.id}};
  }
  const fields = "id,reported_name,device_time,received_at,reviewed_at,stores(name),attendance_kiosk_devices(device_name)";
  const [pending,done] = await Promise.all([
    sb.from(reports).select(fields,{count:"exact"}).in("store_id",storeIds)
      .is("reviewed_at",null).order("received_at").limit(100),
    sb.from(reports).select(fields).in("store_id",storeIds)
      .not("reviewed_at","is",null).order("reviewed_at",{ascending:false}).limit(20),
  ]);
  if (pending.error || done.error) throw pending.error || done.error;
  return {status:200,body:{pending:pending.data,reviewed:done.data,pending_count:pending.count}};
}
