// Only verified household members can read the release; same user only can write personal saves.
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
const rules=await readFile('database.rules.json','utf8');
const env=await initializeTestEnvironment({projectId:'family-hub-rules',database:{host:'127.0.0.1',port:9000,rules}});
const household='households/pokemon-test',root=household+'/pokemonBattle';
const google=uid=>env.authenticatedContext(uid,{email:uid+'@example.com',email_verified:true,firebase:{sign_in_provider:'google.com'}}).database();
test.beforeEach(()=>env.withSecurityRulesDisabled(ctx=>ctx.database().ref(household).set({members:{alice:{email:'alice@example.com'},bob:{email:'bob@example.com'}},pokemonBattle:{release:{version:'sample',packed:'private'},saves:{bob:{rev:1,blob:'other',updatedAt:1}}}})));
test.after(()=>env.cleanup());
test('release private, member read only, no parent path permission',async()=>{
 await assertSucceeds(google('alice').ref(root+'/release').get());await assertFails(google('outsider').ref(root+'/release').get());await assertFails(env.unauthenticatedContext().database().ref(root+'/release').get());await assertFails(google('alice').ref(root).get());await assertFails(google('alice').ref(root+'/release/packed').set('public'));await assertFails(google('alice').ref(root+'/release').remove());
 const unverified=env.authenticatedContext('alice',{email:'alice@example.com',email_verified:false,firebase:{sign_in_provider:'google.com'}}).database();await assertFails(unverified.ref(root+'/release').get());
});
test('save own UID only, monotonic revision, no delete or extra fields',async()=>{
 const a=google('alice'),path=root+'/saves/alice';await assertSucceeds(a.ref(path).set({rev:1,blob:'save',updatedAt:1}));await assertFails(a.ref(path).set({rev:1,blob:'old',updatedAt:2}));await assertSucceeds(a.ref(path).set({rev:2,blob:'new',updatedAt:2}));await assertFails(a.ref(path).set({rev:3,blob:'new',updatedAt:3,extra:true}));await assertFails(a.ref(path).child('blob').set('partial overwrite'));await assertFails(a.ref(path).remove());await assertFails(a.ref(root+'/saves/bob').get());await assertFails(a.ref(root+'/saves/bob').set({rev:2,blob:'x',updatedAt:2}));await assertFails(google('outsider').ref(root+'/saves/outsider').set({rev:1,blob:'x',updatedAt:2}));
});

test('two same-account devices do not silently overwrite the other revision',async()=>{
 const path=root+'/saves/alice',phone=google('alice').ref(path),pc=google('alice').ref(path);
 await assertSucceeds(phone.set({rev:1,blob:'initial',updatedAt:1}));
 const write=async(ref,blob)=>{let listener;try{await new Promise((resolve,reject)=>{listener=ref.on('value',resolve,reject)});return await ref.transaction(current=>current?.rev===1?{rev:2,blob,updatedAt:2}:undefined,undefined,false)}finally{if(listener)ref.off('value',listener)}};
 const first=await write(phone,'phone progress'),second=await write(pc,'computer progress');
 const observed=(await pc.get()).val();if(!first.committed||second.committed||observed.blob!=='phone progress')throw Error('Stale device result: '+JSON.stringify({first:first.committed,second:second.committed,observed}));
});
