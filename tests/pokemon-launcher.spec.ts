import {test,expect} from '@playwright/test';
import {gzipSync} from 'node:zlib';import {createHash} from 'node:crypto';
test('public launcher is locked, verified package works offline under dedicated scope',async({page,context})=>{
 await page.goto('pokemon-battle/');
 await expect(page.locator('#game')).toBeHidden();
 await page.evaluate(async()=>{const reg=await navigator.serviceWorker.ready; if(!reg.scope.includes('pokemon-battle'))throw Error('Wrong worker scope');});
 await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.includes('/pokemon-battle/game-sw.js'));
 await expect(page.locator('#status')).not.toHaveText('正在检查游戏…');
 const files={'index.html':Buffer.from('<!doctype html><meta charset=utf-8><h1>offline fixture</h1><script src="app.js"></script>').toString('base64'),'app.js':Buffer.from('localStorage.setItem("synthetic-pokemon-check","ready")').toString('base64'),'ai/worker.mjs':Buffer.from('// fixture').toString('base64')};
 const compressed=gzipSync(JSON.stringify(files));const version=createHash('sha256').update(compressed).digest('hex').slice(0,24);const record={version,encoding:'gzip-json-base64-v1',packed:compressed.toString('base64')};
 await page.evaluate(async(record)=>{const moduleURL=new URL('release-cache.mjs',location.href).href;const installer=await import(moduleURL);const v=await installer.installRelease(record,new URL('./',location.href));localStorage.setItem('familyhub-pokemon-installed',v);},record);
 // Some WebViews still report online while all network requests fail.
 await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>true,configurable:true}));
 await context.setOffline(true);await page.reload();await expect(page.frameLocator('#game').getByRole('heading',{name:'offline fixture'})).toBeVisible({timeout:30000});
 await expect.poll(()=>page.evaluate(()=>localStorage.getItem('synthetic-pokemon-check'))).toBe('ready');
 await expect(page.locator('#status')).toContainText('离线游玩');
 await context.setOffline(false);
});
