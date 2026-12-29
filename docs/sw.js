// Installability only. Never cache radiographs, sessions, API responses or study data.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method==='GET'&&url.origin===self.location.origin&&url.pathname.startsWith(new URL(self.registration.scope).pathname)){
  event.respondWith(fetch(event.request,{cache:'no-store'}));
 }
});
