const C='machi-order-v71-85';
const A=[
  '/index.html','/login.html','/reset-password.html','/order-entry.html','/staff-order.html','/launchpad.html','/store-command.html','/store-home.css','/live-pay.js','/product-admin.html','/product-admin-groups.js','/opening-check.html','/opening-check.js','/closing.html','/closing-overview.js','/register-safe.js','/inventory.html','/inventory-review.js','/inventory-sheet.css','/prep.html','/inventory-message-import.html','/inventory-text-parser.js','/operation-log.html','/system-check.html','/offline.html','/website-inquiries.html','/takeout-settings.html','/kitchen.html','/cashier.html','/today.html','/staff.html','/time-clock.html','/my-shifts.html','/shift-request.html','/shift-builder.html','/shift-collection.html','/shift-review.html','/emergency-cover.html','/notifications.html','/staff-notices.js','/hygiene.html','/labor-dashboard.html','/daily-profit.html','/sales-report.html','/period-sales.html','/period-sales.js','/sales-book-history.js','/monthly-sales-grid.js','/monthly-sales-grid.css','/sales-charts.html','/sales-charts.js','/sales-charts.css','/sales-book-journal.js','/menu-sales.html','/menu-sales.js','/external-channel-sales.html','/external-channel-csv.js','/external-channel-sales.js','/financial-analysis.html','/financial-analysis.js','/receipt-capture.html','/receipt-capture.js','/invoice-management.html','/invoice-management.js','/cost-editor.html','/staff-meal.html','/staff-management.html','/staff-colors.js','/personal-shift-api.js','/attendance-kiosk.html','/attendance-entry.css','/attendance-entry.js','/attendance-face.js','/attendance-arrival-report.js','/payroll.html',
  '/kitchen-tablet.css','/kitchen-tablet.js','/kitchen-device-test.js','/kitchen-test.html','/order-list-sync.js','/machi-app.js','/machi-design-system.css','/machi-ui-config.js','/daily-check.js','/filing-readiness.html','/filing-readiness.js','/filing-readiness-rules.js','/monthly-review.html','/monthly-review.js','/monthly-review-rules.js','/journal-sources.html','/journal-sources.js','/cash-reconciliation.js','/settlement-review.html','/settlement-review.js','/settlement-csv.js','/settlement-export.js','/settlement-window.js','/campaign-log.html','/campaign-log.js','/manifest.webmanifest','/kitchen.webmanifest','/kitchen-shirakibaru.webmanifest','/kitchen-shirakibaru.html','/kitchen-apps.html',
  '/store-home-nagahama.webmanifest','/store-home-shirakibaru.webmanifest',
  '/assets/brand/151-home-180.png','/assets/brand/151-home-192.png','/assets/brand/151-home-512.png',
  '/assets/brand/151-logo-white.webp','/assets/vendor/qrcode.js',
  '/assets/menu-items/web/hakata-aburasoba.webp','/assets/menu-items/web/ebi-shio-aburasoba.webp','/assets/menu-items/web/iki-beef-hakata.webp','/assets/menu-items/web/iki-beef-ebi-shio.webp',
  '/assets/menu-items/web/chashu-hakata.webp','/assets/menu-items/web/chashu-ebi-shio.webp','/assets/menu-items/web/double-aburasoba.webp',
  '/assets/menu-items/web/extra-chashu.webp','/assets/menu-items/web/takana.webp','/assets/menu-items/web/spicy-takana.webp','/assets/menu-items/web/raw-egg.webp','/assets/menu-items/web/half-boiled-egg.webp','/assets/menu-items/web/iki-premium-beef.webp','/assets/menu-items/web/dashi.webp',
  '/assets/menu-items/web/set-a.webp','/assets/menu-items/web/set-b.webp','/assets/menu-items/web/set-c.webp','/assets/menu-items/web/set-d.webp','/assets/menu-items/web/set-e.webp',
  '/assets/menu-items/web/dumplings-3.webp','/assets/menu-items/web/dumplings-5.webp','/assets/menu-items/web/edamame.webp','/assets/menu-items/web/iriko-mayo.webp','/assets/menu-items/web/grilled-chashu.webp',
  '/assets/menu-items/web/chashu-don.webp','/assets/menu-items/web/soup-dumplings-3.webp','/assets/menu-items/web/soup-dumplings-5.webp',
  '/assets/menu-items/web/beer.webp','/assets/menu-items/web/highball.webp','/assets/menu-items/web/lemon-sour.webp','/assets/menu-items/web/shochu.webp',
  '/assets/menu-items/web/cola.webp','/assets/menu-items/web/ginger-ale.webp','/assets/menu-items/web/orange-juice.webp','/assets/menu-items/web/calpis.webp','/assets/menu-items/web/oolong-tea.webp'
];
self.addEventListener('install',event=>event.waitUntil(caches.open(C).then(cache=>cache.addAll(A)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==C).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(url.origin!==location.origin||url.pathname.startsWith('/.netlify/')||url.pathname.includes('/functions/'))return;
  event.respondWith(fetch(event.request).then(response=>{
    if(!response.ok)return response;
    const copy=response.clone();
    caches.open(C).then(cache=>cache.put(event.request,copy));
    return response;
  }).catch(async()=>{
    const cached=await caches.match(event.request);
    if(event.request.mode==='navigate'){
      const page=url.pathname.match(/^\/(launchpad|store-command)(?:\.html)?\/?$/);
      if(page){
        const entry=cached||await caches.match('/'+page[1]+'.html');
        if(entry)return entry.redirected?new Response(entry.body,{headers:entry.headers}):entry;
      }
    }
    if(cached)return cached;
    if(event.request.mode==='navigate' && /^\/attendance-kiosk(?:\.html)?\/?$/.test(url.pathname)) {
      const kiosk=await caches.match('/attendance-kiosk.html');
      if(kiosk)return kiosk;
    }
    if(event.request.mode==='navigate')return caches.match('/offline.html');
    return new Response('',{status:503,statusText:'Offline'});
  }));
});

self.addEventListener('push',event=>{
  const msg=event.data?.json()||{};
  const store=Number(msg.store)===2?2:1;
  const page=msg.type?'notifications':'staff-talk';
  const tag=msg.type?'notice-'+store+'-'+(msg.notice||msg.type):'staff-talk-'+store;
  event.waitUntil(self.registration.showNotification(msg.title||'スタッフ連絡に新着メッセージがあります',{
    body:msg.body||'',tag,data:{store,page}
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const data=event.notification.data||{};
  const page=data.page==='notifications'?'notifications':'staff-talk';
  event.waitUntil(self.clients.openWindow('/'+page+'.html?store_id='+(Number(data.store)===2?2:1)));
});
