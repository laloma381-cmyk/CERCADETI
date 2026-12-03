const CACHE="cerca-de-ti-v3",SHELL=["./","./index.html","./contrata.html","./manifest.webmanifest","./icon.svg","./redesign.css","./ads.js","./ads-config.js","./paypal-config.js","./directory.js","./admin.js","./search-utils.js"];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{
  const r=e.request;
  if(r.method!=="GET"||new URL(r.url).origin!==self.location.origin)return;
  if(r.mode==="navigate"){
    e.respondWith(fetch(new Request(r,{cache:"no-store"})).then(res=>{
      if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(r,copy));}
      return res;
    }).catch(()=>caches.match(r).then(c=>c||caches.match("./index.html"))));
    return;
  }
  e.respondWith(fetch(new Request(r,{cache:"no-store"})).then(res=>{
    if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(r,copy));}
    return res;
  }).catch(()=>caches.match(r)));
});
