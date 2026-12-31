// Verify and install the authorized private release into the separately scoped cache.
const cacheName=v=>'familyhub-pokemon-game-'+v;
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const mime=name=>name.endsWith('.wasm')?'application/wasm':name.endsWith('.png')?'image/png':name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.css')?'text/css':/\.m?js$/.test(name)?'text/javascript':name.endsWith('.webmanifest')?'application/manifest+json':'text/plain';
export async function installed(v,base){return /^[a-f0-9]{24}$/.test(v??'')&&await caches.has(cacheName(v))&&Boolean(await (await caches.open(cacheName(v))).match(new URL('play/'+v+'/.complete',base)))}
export async function installRelease(record,base){
 if(record?.encoding!=='gzip-json-base64-v1'||!record.packed||record.packed.length>8000000||!/^[a-f0-9]{24}$/.test(record.version))throw Error('游戏包不完整');
 const compressed=bytes(record.packed),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',compressed)),v=>v.toString(16).padStart(2,'0')).join('');if(hash.slice(0,24)!==record.version)throw Error('游戏包校验失败');
 const inflated=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
 if(!inflated['index.html']||!inflated['app.js']||!inflated['ai/worker.mjs'])throw Error('缺少对战引擎');
 const cache=await caches.open(cacheName(record.version));
 for(const [name,data] of Object.entries(inflated)){
  if(!/^(index\.html|app\.js|style\.css|manifest\.webmanifest|[A-Z-]+\.txt|(?:assets|icons|ai)\/[A-Za-z0-9_.\/-]+)$/.test(name)||name.includes('..'))throw Error('游戏包文件名无效');
  await cache.put(new URL('play/'+record.version+'/'+name,base),new Response(bytes(data),{headers:{'content-type':mime(name)}}));
 }
 await cache.put(new URL('play/'+record.version+'/.complete',base),new Response('complete'));
 return record.version;
}
