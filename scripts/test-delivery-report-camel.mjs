import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {deliveryHandler} from '../supabase/functions/delivery-report-camel/handler.mjs';

const store='camel-store-example',ref='c8180b45-3244-4dd6-9f09-ac2b504fd549';
const env={CAMEL_CLIENT_ID:'fixture',CAMEL_CLIENT_SECRET:'test-secret',SUPABASE_URL:'https://db.example',SUPABASE_SERVICE_ROLE_KEY:'fixture'};
const calls=[];
let detail={order_id:ref,store:{id:store},delivery_service:'UBER_EATS',items_total_price:2100,store_promo_discount:200,delivery_fee:400,order_date_and_time:'2026-12-10T12:00:00+09:00'};
const request=async (url,options)=>{
  calls.push({url,options});
  if(url.endsWith('/oauth/token')) return Response.json({access_token:'fixture',expires_in:600});
  if(url.includes('/orders/')) return Response.json(detail);
  if(url.endsWith('record_delivery_report_order'))return Response.json('received');
  throw Error('unexpected URL');
};
const handler=deliveryHandler({getEnv:k=>env[k],request});
async function send(type,valid=true) {
  const body=JSON.stringify({event_type:type,event_id:'test',event_time:1797000000,event_data:{order_id:ref,store_id:store}});
  const sig=createHmac('sha256',valid?env.CAMEL_CLIENT_SECRET:'other').update(body).digest('hex');
  return (await handler(new Request('https://fixture.example',{method:'POST',headers:{'X-Camel-Signature':sig},body}))).status;
}
assert.equal(await send('OrderCreated'),200);
assert.equal(await send('OrderFinished',false),401);
assert.equal(calls.length,0);
assert.equal(await send('OrderFinished'),200);
assert.equal(JSON.parse(calls.at(-1).options.body).p_item_sales,1900);
assert.equal(calls.length,3);
assert.equal(await send('OrderCancelled'),200);
assert.equal(calls.length,4);
assert.equal(JSON.parse(calls.at(-1).options.body).p_cancelled,true);
detail={...detail,store:{id:'different'}};
assert.equal(await send('OrderFinished'),503);
assert.equal(calls.length,5);
console.log('Passed signed finish/cancel, wrong store, provider amounts, authentication and ignored events.');
