import {test} from 'node:test';
import assert from 'node:assert/strict';
import Backup from '../backup-utils.js';
import {fixture} from './backup-fixture.cjs';
import {baselineFixture} from './cloud-fixture.mjs';
import {validateCloud} from '../cloud/ledger-model.mjs';
import {repository} from '../cloud/repository.mjs';
import {DeviceLedger,MODE,cacheKey} from '../cloud/device.mjs';
import {CURRENT_CONTRACT} from '../cloud/contract.mjs';
async function setup(){
 const snapshot=await baselineFixture(),owner=snapshot.owner;
 snapshot.rows.water_events.push({...snapshot.rows.water_events[0],id:crypto.randomUUID()});
 snapshot.state=await validateCloud(snapshot,owner);
 const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 let user={id:owner},writes=0,contract=CURRENT_CONTRACT;
 const client={supabaseUrl:'https://synthetic.invalid',auth:{getUser:async()=>({data:{user}})},rpc:async(name)=>{if(name==='ledger_capabilities')return {data:contract};if(name==='ledger_read')return {data:structuredClone(snapshot)};writes++;throw Error('Activation must not write');}};
 const repo=repository(client,owner,{storage}),d=new DeviceLedger({storage,repo,owner});d.unlock(owner);
 return {snapshot,owner,storage,d,repo,values,writes:()=>writes,user:u=>user=u,contract:c=>contract=c};
}
test('fresh empty-local/populated-cloud device downloads evolved ledger without upload',async()=>{
 const x=await setup(),local=structuredClone(x.snapshot.state);local.transactions=[];local.condition=[];local.recurringCharges=[];local.settings.waterdropPayback.waterdropCompletions=[];local.settings.waterdropPayback.gallonsLogged=0;
 const original=JSON.stringify(local);x.storage.setItem('fiftyA-ledger-v1',original);let recovery;
 await assert.rejects(()=>validateCloud(x.snapshot,x.owner,true),/reconciliation/); // Reproduces the old migration-only gate.
 await x.d.activate(local,()=>null,async(id,b)=>{recovery=b;await Backup.validate(b)});
 assert.equal(x.writes(),0);assert.equal(x.d.view().transactions.length,9);assert.equal(x.d.view().settings.waterdropPayback.gallonsLogged,28);assert.equal(recovery.state.transactions.length,0);assert.equal(x.storage.getItem('fiftyA-ledger-v1'),original);assert.equal(JSON.parse(x.storage.getItem(MODE)).mode,'cloud');assert.deepEqual(x.d.data.queue,[]);
 const restored=new DeviceLedger({storage:x.storage,repo:x.repo,owner:x.owner});assert.equal(restored.view(),null);restored.unlock(x.owner);await restored.refresh();assert.equal(restored.view().transactions.length,9);assert.equal(x.writes(),0);
});
test('nonempty local ledger and embedded receipt/property recovery remain intact',async()=>{
 const x=await setup(),f=fixture(),raw=JSON.stringify(f.state);x.storage.setItem('fiftyA-ledger-v1',raw);x.d.data.archivedIntents=[{operations:[{id:'preserved'}]}];let recovery;
 await x.d.activate(f.state,f.get,async(id,b)=>{recovery=b;await Backup.validate(b)});
 assert.equal(recovery.attachments.length,2);assert.equal(x.writes(),0);assert.equal(x.d.data.archivedIntents[0].operations[0].id,'preserved');x.d.rollback();assert.equal(x.storage.getItem('fiftyA-ledger-v1'),raw);assert.equal(JSON.parse(x.storage.getItem(MODE)).mode,'local');
});
for(const failure of ['read','recovery','render','signout','account','local-edit','cache-edit'])test(`interrupted activation (${failure}) cannot select cloud mode or upload local records`,async()=>{
 const x=await setup(),f=fixture();x.storage.setItem('fiftyA-ledger-v1','preserved');
 if(failure==='read')x.repo.loadExistingLedger=async()=>{throw Error('offline')};
 await assert.rejects(()=>x.d.activate(f.state,f.get,async()=>{if(failure==='recovery')throw Error('Recovery storage full');if(failure==='signout')x.d.lock();if(failure==='account')x.user({id:'another'});if(failure==='local-edit')x.storage.setItem('fiftyA-ledger-v1','newer local edit');if(failure==='cache-edit')x.storage.setItem(cacheKey(x.owner),'newer cache');},()=>{if(failure==='render')throw Error('Render failed')}));
 assert.equal(x.storage.getItem(MODE),null);assert.equal(x.storage.getItem('fiftyA-ledger-v1'),failure==='local-edit'?'newer local edit':'preserved');assert.equal(x.writes(),0);assert.equal(x.d.busy,false);
});
test('pending mutations and evidence recovery block activation without discarding intent',async()=>{
 for(const kind of ['queue','photo']){const x=await setup(),f=fixture();if(kind==='queue')x.d.persist({...x.d.data,queue:[{id:'pending',changes:{}}]});else x.storage.setItem('50a-evidence-operation:'+x.owner,'{"pending":true}');const before=[...x.values];await assert.rejects(()=>x.d.activate(f.state,f.get,()=>{}),/Pending/);assert.deepEqual([...x.values],before);assert.equal(x.writes(),0);}
});
test('incompatible contract and wrong owner fail closed before local activation',async()=>{
 const x=await setup(),f=fixture();x.contract({...CURRENT_CONTRACT,contract_version:5});await assert.rejects(()=>x.d.activate(f.state,f.get,()=>{}),/Cloud update required/);assert.equal(x.storage.getItem(MODE),null);x.contract(CURRENT_CONTRACT);x.user({id:'another'});await assert.rejects(()=>x.repo.loadExistingLedger());assert.equal(x.writes(),0);
});
test('failure writing activation marker retains local data and verified recovery; retry is read-only',async()=>{
 const x=await setup(),f=fixture();x.storage.setItem('fiftyA-ledger-v1','preserved');const set=x.storage.setItem;let fail=true,recovery=0;x.storage.setItem=(k,v)=>{if(k===MODE&&fail)throw Error('Quota exceeded');set(k,v)};
 await assert.rejects(()=>x.d.activate(f.state,f.get,async()=>{recovery++}),/Quota/);assert.equal(x.storage.getItem(MODE),null);assert.equal(x.storage.getItem('fiftyA-ledger-v1'),'preserved');assert.equal(recovery,1);fail=false;await x.d.activate(f.state,f.get,async()=>{recovery++});assert.equal(x.writes(),0);assert.equal(JSON.parse(x.storage.getItem(MODE)).mode,'cloud');
});
