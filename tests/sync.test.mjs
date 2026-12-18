import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SyncLifecycle} from '../cloud/sync-lifecycle.mjs';
import {DeviceLedger,cacheKey} from '../cloud/device.mjs';
import {baselineFixture} from './cloud-fixture.mjs';
import {fromCloud} from '../cloud/ledger-model.mjs';
const tick=()=>new Promise(r=>setTimeout(r,5));
async function until(fn){for(let i=0;i<200;i++){if(fn())return;await tick();}assert.fail('Synthetic lock did not settle');}
function locks(){let held=false,queue=[];const pump=()=>{if(held)return;const job=queue.shift();if(!job)return;held=true;job.started=true;Promise.resolve().then(()=>job.callback({name:'50a-cloud-editor'})).then(job.resolve,job.reject).finally(()=>{held=false;pump();});};return {request:(name,{signal},callback)=>new Promise((resolve,reject)=>{const job={callback,resolve,reject,started:false};queue.push(job);signal.addEventListener('abort',()=>{if(job.started)return;queue=queue.filter(j=>j!==job);reject(Object.assign(Error('aborted'),{name:'AbortError'}));},{once:true});pump();})};}
test('local lock contention retries automatically, hidden waiter cancels, resume reacquires',async()=>{
 const local=locks();let a=false,b=false;const A=new SyncLifecycle({locks:local,visible:()=>true,onLease:v=>a=v,sync:()=>{},interval:10000});const B=new SyncLifecycle({locks:local,visible:()=>true,onLease:v=>b=v,sync:()=>{},interval:10000});
 try{await until(()=>a);assert.equal(b,false);B.hide();A.hide();await until(()=>!a);assert.equal(b,false);B.show();await until(()=>b);A.show();B.hide();await until(()=>a);assert.equal(b,false);}finally{A.stop();B.stop();}
});
test('independent browser profiles never contend for each other’s lock',async()=>{
 let a=false,b=false;const A=new SyncLifecycle({locks:locks(),visible:()=>true,onLease:v=>a=v,sync:()=>{}}),B=new SyncLifecycle({locks:locks(),visible:()=>true,onLease:v=>b=v,sync:()=>{}});try{await until(()=>a&&b);}finally{A.stop();B.stop();}
});
test('background release waits for in-flight work and polling stops while hidden',async()=>{
 let busy=true,held=false,calls=0;const c=new SyncLifecycle({locks:locks(),visible:()=>true,canRelease:()=>!busy,onLease:v=>held=v,sync:()=>{calls++},interval:1000});try{await until(()=>held);c.hide();assert.equal(held,true);busy=false;c.update();await until(()=>!held);const n=calls;await new Promise(r=>setTimeout(r,130));assert.equal(calls,n);c.show();await until(()=>calls>n);}finally{busy=false;c.stop();}
});
async function model(){const snap=await baselineFixture();snap.state=fromCloud(snap,snap.owner);const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};let remote=structuredClone(snap);const repo={checkCompatibility:async()=> 'compatible',loadLedger:async()=>structuredClone(remote),assertCompatible:()=>{}};const a=new DeviceLedger({storage,repo,owner:snap.owner});a.unlock(snap.owner);a.persist({owner:snap.owner,confirmed:snap,draft:snap.state,draftRows:snap.rows,queue:[]});return {snap,storage,repo,a,remote:v=>remote=v};}
test('new cloud revision is ordinary catch-up without an open form; open form remains protected',async()=>{
 const {a,snap,remote}=await model(),next=structuredClone(snap);next.rows.transactions[0].merchant='Synthetic remote edit';next.revision='new';next.state=fromCloud(next,next.owner);remote(next);
 await assert.rejects(()=>a.checkCompatibility(),/form is preserved/);assert.equal(a.view().transactions.find(t=>t.id===next.rows.transactions[0].id).merchant,snap.rows.transactions[0].merchant);
 await a.checkCompatibility({preserveForm:false});assert.equal(a.data.confirmed.revision,'new');assert.equal(a.view().transactions.find(t=>t.id===next.rows.transactions[0].id).merchant,'Synthetic remote edit');assert.equal(a.data.queue.length,0);
});
test('a stale same-browser editor cannot overwrite another tab’s durable queue',async()=>{
 const {a,snap,storage,repo}=await model();const b=new DeviceLedger({storage,repo,owner:snap.owner});b.unlock(snap.owner);const first=structuredClone(a.view());first.budget=410;a.capture(first);const saved=storage.getItem(cacheKey(snap.owner));const stale=structuredClone(b.view());stale.budget=420;assert.throws(()=>b.capture(stale),/older local data/);assert.equal(storage.getItem(cacheKey(snap.owner)),saved);b.adoptCache();assert.equal(b.view().budget,410);assert.equal(b.data.queue[0].id,a.data.queue[0].id);
});

test('lock-provider failure reports attention without a retry loop or unsafe lease',async()=>{let calls=0,errors=0,held=false;const c=new SyncLifecycle({locks:{request:async()=>{calls++;throw Error('unavailable')}},visible:()=>true,onLease:v=>held=v,sync:()=>{},onError:()=>errors++});try{await until(()=>errors===1);await tick();assert.equal(calls,1);assert.equal(held,false);c.show();await until(()=>errors===2);assert.equal(calls,2);}finally{c.stop();}});
