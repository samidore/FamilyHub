// Publish the private compressed game artifact through the existing authorized local admin account.
import {readFile} from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';
import {cert,initializeApp,deleteApp} from 'firebase-admin/app';import {getDatabase} from 'firebase-admin/database';
const file=process.argv[2];if(!file)throw Error('Usage: node scripts/publish-pokemon-release.mjs <private release JSON>');
const data=JSON.parse(await readFile(file,'utf8'));const compressed=Buffer.from(data.packed,'base64');const version=createHash('sha256').update(compressed).digest('hex').slice(0,24);
if(data.encoding!=='gzip-json-base64-v1'||version!==data.version||data.packed.length>8_000_000)throw Error('Invalid or oversized release');
const dir=path.join(process.env.LOCALAPPDATA,'FamilyHub'),config=JSON.parse(await readFile(path.join(dir,'config.json'),'utf8'));
const account=JSON.parse(await readFile(path.resolve(dir,config.credentials),'utf8'));
const location=`households/${config.householdId}/pokemonBattle/release`,url=new URL(location+'/version.json',config.databaseURL.endsWith('/')?config.databaseURL:config.databaseURL+'/');
async function denyCheck(){const r=await fetch(url,{cache:'no-store'});if(![401,403].includes(r.status))throw Error('Public read must be denied; got '+r.status);return r.status}
const before=await denyCheck();const app=initializeApp({credential:cert(account),databaseURL:config.databaseURL},'pokemon-release-publisher');
try{const ref=getDatabase(app).ref(location);await ref.set(data);const observed=(await ref.child('version').get()).val();if(observed!==version)throw Error('Release not verified');const after=await denyCheck();console.log(JSON.stringify({version,encodedBytes:data.packed.length,unauthenticatedBefore:before,unauthenticatedAfter:after,verified:true}));}finally{await deleteApp(app)}
