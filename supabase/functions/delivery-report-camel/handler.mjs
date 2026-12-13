// Read-only Camel integration. The provider supplies the signed event and order ID.
// Only financial fields from the authenticated order response reach the daily report.
const api = 'https://api.camel.kitchen/public-api/v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
async function validSignature(bytes, signature, secret) {
  const key = await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const expected = Uint8Array.from(signature.match(/../g), hex => parseInt(hex,16));
  return crypto.subtle.verify('HMAC',key,expected,bytes);
}
const yen = value => Number.isSafeInteger(value) && value >= 0 && value <= 1000000000;
export function deliveryHandler({getEnv,request=fetch}) {
  let cachedToken, expires = 0;
  async function token(id,secret) {
    if (cachedToken && Date.now() < expires) return cachedToken;
    const response = await request(api+'/oauth/token',{method:'POST',
      body:new URLSearchParams({grant_type:'client_credentials',client_id:id,client_secret:secret,scope:'orders.read'}),
      signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw Error('token unavailable');
    const data = await response.json();
    if (typeof data.access_token !== 'string' || !data.access_token) throw Error('missing token');
    cachedToken = data.access_token;
    expires = Date.now()+1000*Math.max(0,(Number(data.expires_in)||0)-60);
    return cachedToken;
  }
  async function record(payload) {
    const key=getEnv('SUPABASE_SERVICE_ROLE_KEY');
    const res=await request(getEnv('SUPABASE_URL')+'/rest/v1/rpc/record_delivery_report_order',{
      method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(8000)});
    if (!res.ok) throw Error('record unavailable');
  }
  return async req => {
    if(req.method!=='POST') return new Response(null,{status:405,headers:{Allow:'POST'}});
    const secret=getEnv('CAMEL_CLIENT_SECRET'), id=getEnv('CAMEL_CLIENT_ID');
    if(!secret || !id) return new Response(null,{status:503});
    if(Number(req.headers.get('content-length'))>32768) return new Response(null,{status:413});
    const signature=req.headers.get('X-Camel-Signature');
    if(!/^[0-9a-f]{64}$/i.test(signature||'')) return new Response(null,{status:401});
    const reader=req.body?.getReader();
    if(!reader) return new Response(null,{status:400});
    const buffer=new Uint8Array(32768);
    let length=0;
    try {
      while(true) {
        const {done,value}=await reader.read();
        if(done) break;
        if(length+value.length>buffer.length) { await reader.cancel(); return new Response(null,{status:413}); }
        buffer.set(value,length); length+=value.length;
      }
    } finally { reader.releaseLock(); }
    const raw=buffer.subarray(0,length);
    if(!await validSignature(raw,signature,secret)) return new Response(null,{status:401});
    let event;
    try { event=JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response(null,{status:400}); }
    if(!event || typeof event.event_type!=='string') return new Response(null,{status:400});
    if(!['OrderFinished','OrderCancelled'].includes(event.event_type)) return new Response(null,{status:200});
    const ref=event.event_data?.order_id, store=String(event.event_data?.store_id??'').trim();
    const when=new Date(event.event_time*1000);
    if(!uuid.test(ref)||!store||!Number.isSafeInteger(event.event_time)||!Number.isFinite(when.getTime())) return new Response(null,{status:400});
    const payload={p_store_ref:store,p_order_ref:ref,p_event_at:when.toISOString(),
      p_medium:null,p_ordered_at:null,p_cancelled:event.event_type==='OrderCancelled',p_item_sales:0};
    try {
      if(!payload.p_cancelled) {
        const access=await token(id,secret);
        const res=await request(api+'/orders/'+ref,{headers:{Authorization:'Bearer '+access},signal:AbortSignal.timeout(8000)});
        if(res.status===401) { cachedToken=null; expires=0; }
        if(!res.ok) throw Error('order unavailable');
        const order=await res.json();
        const discount=order.store_promo_discount??0;
        if(order.order_id!==ref || String(order.store?.id)!==store ||
          !order.delivery_service || !yen(order.items_total_price) || !yen(discount) || discount>order.items_total_price ||
          !/(Z|[+-]\d\d:\d\d)$/.test(order.order_date_and_time) || !Number.isFinite(Date.parse(order.order_date_and_time))) {
          throw Error('order needs review');
        }
        payload.p_medium=order.delivery_service;
        payload.p_ordered_at=order.order_date_and_time;
        payload.p_cancelled=['CANCELED','CANCELLED'].includes(order.state);
        payload.p_item_sales=payload.p_cancelled?0:order.items_total_price-discount;
      }
      await record(payload);
      return new Response(null,{status:200});
    } catch {
      console.error('Delivery report event needs retry',event.event_id);
      return new Response(null,{status:503});
    }
  };
}
