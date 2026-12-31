// Only the loader is public. Login, release and cloud saves use the existing FamilyHub Firebase project.
import {SAVE_KEY,META_KEY,validSave,decideSave} from './save-sync.mjs';
import {installed,installRelease} from './release-cache.mjs';
const $=id=>document.getElementById(id),status=$('status'),game=$('game');
const versionKey='familyhub-pokemon-installed',ownerKey='familyhub-pokemon-save-owner';
const base=new URL('./',location.href);
const config=window.POKEMON_CONFIG;let version=localStorage.getItem(versionKey),api,auth,db,saveRef,remoteConflict,working=false,queued=false,timer;
const say=text=>{status.textContent=text;$('message').textContent=text};
function localSave(){const v=localStorage.getItem(SAVE_KEY);return validSave(v??'')?v:null}
function meta(){try{return JSON.parse(localStorage.getItem(META_KEY)||'null')}catch{return null}}
function setMeta(remote){localStorage.setItem(META_KEY,JSON.stringify({rev:remote?.rev??0,blob:remote?.blob??null}))}
function backup(blob){if(blob)localStorage.setItem('familyhub-pokemon-save-backup-'+Date.now(),blob)}
function useSave(blob){if(blob)localStorage.setItem(SAVE_KEY,blob);else localStorage.removeItem(SAVE_KEY);if(!game.hidden)game.contentWindow.location.reload()}
async function play(v){if(!await installed(v,base))return false;if(game.hidden||game.dataset.version!==v){game.dataset.version=v;game.src=new URL('play/'+v+'/index.html',base).href;game.hidden=false;$('gate').hidden=true;$('remove').hidden=false;$('retry').hidden=false}return true}
async function ensureWorker(){
 if(!('serviceWorker'in navigator)||!isSecureContext)throw Error('请用 HTTPS Safari 打开');
 const reg=await navigator.serviceWorker.register('./game-sw.js',{scope:'./'});
 if(!reg.active)await new Promise((resolve,reject)=>{const w=reg.installing??reg.waiting;if(!w)return reject(Error('离线服务尚未生效'));w.addEventListener('statechange',()=>{if(w.state==='activated')resolve();else if(w.state==='redundant')reject(Error('离线服务安装失败'))});if(w.state==='activated')resolve()});
 if(!navigator.serviceWorker.controller?.scriptURL.endsWith('/pokemon-battle/game-sw.js'))await new Promise(resolve=>{const onChange=()=>{if(navigator.serviceWorker.controller?.scriptURL.endsWith('/pokemon-battle/game-sw.js')){navigator.serviceWorker.removeEventListener('controllerchange',onChange);resolve()}};navigator.serviceWorker.addEventListener('controllerchange',onChange);onChange()});
}
async function firebase(){
 if(api)return;
 if(!config?.apiKey||!config?.databaseURL||!config?.householdId)throw Error('家庭登录配置未准备好');
 const cdn='https://www.gstatic.com/firebasejs/12.17.1/';const [application,authentication,database]=await Promise.all([import(cdn+'firebase-app.js'),import(cdn+'firebase-auth.js'),import(cdn+'firebase-database.js')]);
 const appName='family-hub-'+config.projectId;const app=application.getApps().find(a=>a.name===appName)??application.initializeApp(config,appName);
 auth=authentication.getAuth(app);db=database.getDatabase(app,config.databaseURL);api={...authentication,...database};
 await api.setPersistence(auth,api.browserLocalPersistence);await api.getRedirectResult(auth);await auth.authStateReady();
}
function cloudPath(path){return api.ref(db,`households/${config.householdId}/pokemonBattle/${path}`)}
async function readRemote(){const snap=await api.get(saveRef);const remote=snap.val();if(remote&&(!validSave(remote.blob)||!Number.isInteger(remote.rev)))throw Error('云存档格式无效');return remote}
async function push(blob,expected){
 if(!validSave(blob??''))return false;
 // A get() alone need not prime the RTDB transaction cache; retain a listener until completion.
 const target=saveRef;let unsubscribe;
 try{const initial=await new Promise((resolve,reject)=>{unsubscribe=api.onValue(target,resolve,reject)});
  if((initial.val()?.rev??0)!==expected)return false;
  const tx=await api.runTransaction(target,current=>((current?.rev??0)===expected?{rev:expected+1,blob,updatedAt:api.serverTimestamp()}:undefined),{applyLocally:false});
  if(!tx.committed)return false;setMeta(tx.snapshot.val());return true;
 }finally{unsubscribe?.()}
}
function conflict(remote){remoteConflict=remote;$('conflict').hidden=false;say('两台设备进度不同，等待选择');}
async function sync({opening=false}={}){
 if(!saveRef||!navigator.onLine||!$('conflict').hidden)return;
 if(working){queued=true;return}working=true;
 try{
  const remote=await readRemote(),local=localSave(),decision=decideSave(local,meta(),remote);
  if(decision==='equal'){setMeta(remote);say('云存档已同步');}
  else if(decision==='pull'){
   if(!opening&&!game.hidden){conflict(remote);return}useSave(remote.blob);setMeta(remote);say('已接续云存档');
  }else if(decision==='push'){
   if(await push(local,remote?.rev??0))say('云存档已同步');else conflict(await readRemote());
  }else conflict(remote);
 }catch(error){say('本机已保存，云同步待联网');console.warn('save sync',error.code??error.message)}
 finally{working=false;if(queued){queued=false;queueSync()}}
}
function queueSync(){clearTimeout(timer);timer=setTimeout(()=>sync(),300)}
async function onlineStart(){
 if(!navigator.onLine){say('离线游玩 · 存档保存在本机');return}
 say('正在连接家庭账号…');
 try{
  await firebase();const user=auth.currentUser;
  if(!user||user.isAnonymous){saveRef=null;$('signin').hidden=false;say(version?'登录后同步云存档':'请使用家庭 Google 账号登录');if(version&&game.hidden)$('gate').hidden=false;return}
  $('signin').hidden=true;
  const owner=localStorage.getItem(ownerKey);if(owner&&owner!==user.uid){saveRef=null;say('本机存档属于另一账号。请先换回该账号，避免覆盖');return}
  // Reading release/version is server-authorized, not just a client login gate.
  const root=cloudPath('release'),rev=(await api.get(api.child(root,'version'))).val();
  if(!/^[a-f0-9]{24}$/.test(rev??''))throw Error('家庭游戏尚未发布');
  saveRef=cloudPath('saves/'+user.uid);localStorage.setItem(ownerKey,user.uid);
  await sync({opening:game.hidden});
  if(!await installed(rev,base)){
   say('正在下载私人游戏包…');const record=(await api.get(root)).val();if(record?.version!==rev)throw Error('版本正在更新，请重试');version=await installRelease(record,base);localStorage.setItem(versionKey,version);
  }else{version=rev;localStorage.setItem(versionKey,version)}
  await play(version);for(const name of await caches.keys())if(name.startsWith('familyhub-pokemon-game-')&&name!=='familyhub-pokemon-game-'+version)await caches.delete(name);if($('conflict').hidden)say('离线包已安装 · 存档自动同步');
 }catch(error){saveRef=null;console.warn('game install',error.code??error.message);$('retry').hidden=false;if(version&&await play(version))say('离线游玩 · 本机自动保存（云同步待连接）');else say('家庭登录或下载尚未完成。请重试')}
}
$('signin').onclick=async()=>{try{await firebase();const provider=new api.GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});try{await api.signInWithPopup(auth,provider)}catch(error){if(!['auth/popup-blocked','auth/operation-not-supported-in-this-environment','auth/web-storage-unsupported'].includes(error.code))throw error;await api.signInWithRedirect(auth,provider);return}await onlineStart()}catch(error){say('Google 登录未完成，请重试')}};
$('retry').onclick=()=>onlineStart();
$('remove').onclick=async()=>{if(!confirm('移除本机离线游戏包？存档仍保留。'))return;game.src='about:blank';game.hidden=true;$('gate').hidden=false;$('remove').hidden=true;for(const key of await caches.keys())if(key.startsWith('familyhub-pokemon-game-'))await caches.delete(key);localStorage.removeItem(versionKey);version=null;say('离线包已移除，存档保留。')};
$('keepLocal').onclick=async()=>{if(!saveRef)return;const local=localSave(),remote=remoteConflict;backup(remote?.blob);if(await push(local,remote?.rev??0)){$('conflict').hidden=true;say('本机进度已同步')}else conflict(await readRemote())};
$('useCloud').onclick=()=>{backup(localSave());useSave(remoteConflict?.blob??null);setMeta(remoteConflict);$('conflict').hidden=true;say('已载入云进度')};
window.addEventListener('storage',e=>{if(e.key===SAVE_KEY)queueSync()});window.addEventListener('online',()=>onlineStart());window.addEventListener('offline',()=>say('断网 · 本机自动保存'));
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&navigator.onLine&&saveRef)queueSync()});
try{await ensureWorker();if(!navigator.onLine&&version&&await play(version))say('离线游玩 · 本机自动保存');else await onlineStart();if(game.hidden&&version)await play(version)}catch(error){say(error.message);$('retry').hidden=false}
