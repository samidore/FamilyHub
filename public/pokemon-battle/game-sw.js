/* The separate game scope never caches FamilyHub household pages or database traffic. */
const SHELL='familyhub-pokemon-shell-v2';
const base=self.registration.scope;
const shellPaths=['','index.html','launcher.mjs','save-sync.mjs','release-cache.mjs','manifest.webmanifest'];
const shellURLs=new Set(shellPaths.map(name=>new URL(name,base).href));
self.addEventListener('install',e=>e.waitUntil((async()=>{const c=await caches.open(SHELL);await c.addAll(shellPaths.filter(p=>p!=='index.html').map(p=>new URL(p,base).href));await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET')return;
 const url=new URL(e.request.url);if(!url.href.startsWith(base))return;
 const path=url.href.slice(base.length),game=path.match(/^play\/([a-f0-9]{24})\/(.+)$/);
 if(game){e.respondWith((async()=>{const c=await caches.open('familyhub-pokemon-game-'+game[1]);return (await c.match(e.request))||new Response('游戏文件未安装',{status:404})})());return;}
 if(shellURLs.has(url.href)){e.respondWith((async()=>{const c=await caches.open(SHELL);try{const response=await fetch(e.request);if(response.ok)await c.put(e.request,response.clone());return response}catch(error){return (await c.match(e.request,{ignoreVary:true}))||(path==='index.html'?await c.match(base,{ignoreVary:true}):null)||Response.error()}})());}
});
