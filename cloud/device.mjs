import {classify,friendly,incompatible} from './contract.mjs';
import Backup from '../backup-utils.js';
import {toCloud,diff} from './ledger-model.mjs';
export const MODE='50a-data-mode';
export const cacheKey=owner=>'50a-cloud:'+owner;
export class DeviceLedger {
 constructor({storage,repo,owner,onChange=()=>{},uuid=()=>crypto.randomUUID()}){Object.assign(this,{storage,repo,owner,onChange,uuid});this.data=JSON.parse(storage.getItem(cacheKey(owner))??'null')??{owner,queue:[],recoveryId:JSON.parse(storage.getItem(MODE)||'null')?.recoveryId};this.serialized=storage.getItem(cacheKey(owner));this.unlocked=false;this.busy=false;this.status='Locked';}
 persist(next){if(this.storage.getItem(cacheKey(this.owner))!==this.serialized)throw Error('This page has older local data. Your edit is preserved; close the form to load the latest changes.');const value=JSON.stringify(next);this.storage.setItem(cacheKey(this.owner),value);this.serialized=value;this.data=next;this.onChange();}
 adoptCache(){if(this.busy)return;const value=this.storage.getItem(cacheKey(this.owner));if(value===this.serialized)return;const next=JSON.parse(value);if(!next||next.owner!==this.owner||!Array.isArray(next.queue))throw Error('Device cache needs review; nothing was replaced');this.data=next;this.serialized=value;}

 unlock(owner){if(owner!==this.owner){this.lock();throw Error('Account mismatch; previous cache remains locked');}this.unlocked=true;this.status='Offline — showing cached ledger';this.onChange();}
 lock(){this.unlocked=false;this.status='Locked — sign in as this device’s ledger owner';this.onChange();}
 view(){return this.unlocked?this.data?.draft:null;}
 async activate(local,getAttachment,storeRecovery,verifyRender=()=>{},allowed=()=>true){
  if(!this.unlocked)throw Error('Sign in first');
  if(this.busy)throw Error('Cloud request already in progress');
  const before=this.storage.getItem('fiftyA-ledger-v1'),beforeMode=this.storage.getItem(MODE),beforeCache=this.storage.getItem(cacheKey(this.owner));
  if(JSON.parse(beforeMode||'{}').mode==='cloud')throw Error('This device is already activated');
  if(this.data.queue.length||this.storage.getItem('50a-evidence-operation:'+this.owner))throw Error('Pending cloud changes or photo recovery must be resolved before activation');
  this.busy=true;
  try{
   // Read/download only. No local-to-cloud diff or ledger_apply is permitted here.
   const cloud=await this.repo.loadExistingLedger();
   const backup=await Backup.create(local,getAttachment);await Backup.validate(backup);
   const recoveryId='cloud-before:'+this.uuid();await storeRecovery(recoveryId,backup);
   if(!this.unlocked||!allowed())throw Error('Account changed during activation; local ledger preserved');
   await verifyRender(cloud.state);
   await this.repo.assertOwner();
   if(!this.unlocked||!allowed())throw Error('Account changed during activation; local ledger preserved');
   if(this.storage.getItem('fiftyA-ledger-v1')!==before||this.storage.getItem(MODE)!==beforeMode||this.storage.getItem(cacheKey(this.owner))!==beforeCache)throw Error('Device ledger changed during activation; retry');
   const next={...this.data,owner:this.owner,confirmed:cloud,draft:cloud.state,draftRows:cloud.rows,queue:[],recoveryId,lastRefresh:new Date().toISOString()};
   this.persist(next);
   this.storage.setItem(MODE,JSON.stringify({mode:'cloud',owner:this.owner,recoveryId}));
   this.status='Cloud connected';this.onChange();
  }finally{this.busy=false;}
 }

 capture(state){if(this.busy)throw Error('Cloud refresh in progress; retry save');if(!this.unlocked)throw Error('Cloud ledger is locked');const blocked=this.data.queue.find(o=>o.error);if(blocked)throw Error(blocked.error==='conflict'?'Resolve pending conflict before more changes':friendly({code:blocked.error==='rejected'?'VALIDATION_ERROR':blocked.error}));const rows=toCloud(state,this.owner,this.data.draftRows),changes=diff(this.data.draftRows,rows);if(!Object.keys(changes).length)return;if(!this.repo.assertCompatible)throw incompatible();this.repo.assertCompatible(changes);const queue=[...this.data.queue,{id:this.uuid(),revision:this.data.queue.length?null:this.data.confirmed.revision,changes}];this.persist({...this.data,draft:structuredClone(state),draftRows:rows,queue});this.status='Pending changes';}
 async checkCompatibility({preserveForm=true}={}){if(!this.unlocked||this.busy)throw Error('Finish cloud requests and sign in before checking again.');this.busy=true;this.onChange();try{const state=await this.repo.checkCompatibility();if(!this.unlocked)throw Error('Signed out');if(state==='compatible'&&this.data.queue.length)return 'pending';if(state==='compatible'){const remote=await this.repo.loadLedger();if(!this.unlocked)throw Error('Signed out');const normalized=Object.fromEntries(Object.keys(toCloud(this.data.draft,this.owner,this.data.draftRows)).map(k=>[k,remote.rows[k]||[]]));if(Object.keys(diff(this.data.confirmed.rows,normalized)).length&&preserveForm)throw Error('Ledger changed on another device. Your form is preserved; cancel and reopen it after refreshing.');this.persist({...this.data,confirmed:remote,draftRows:normalized,...(!preserveForm?{draft:remote.state,lastRefresh:new Date().toISOString()}:{} )});if(!preserveForm)this.status='Cloud connected';}return state;}finally{this.busy=false;this.onChange();}}
 async refresh(){if(!this.unlocked||this.busy)return;this.busy=true;this.onChange();try{
  await this.repo.checkCompatibility?.();if(!this.unlocked)return;
  while(this.data?.queue.length){const op=this.data.queue[0];if(op.error){const remote=await this.repo.loadLedger();this.persist({...this.data,confirmed:remote});this.status=friendly({code:op.error==='conflict'?'40001':op.error==='rejected'?'VALIDATION_ERROR':op.error});return;}
   try{const ack=await this.repo.apply(op);if(!this.unlocked)return;const queue=this.data.queue.slice(1).map((o,i)=>i?o:{...o,revision:ack.revision});this.persist({...this.data,queue});}
   catch(e){if(classify(e)!=='OFFLINE'){this.persist({...this.data,queue:this.data.queue.map((o,i)=>i?o:{...o,error:classify(e)==='REVISION_CONFLICT'?'conflict':classify(e)})});this.status=friendly(e);try{const remote=await this.repo.loadLedger();this.persist({...this.data,confirmed:remote})}catch{}return;}throw e;}
  }
  const cloud=await this.repo.loadLedger();if(!this.unlocked)return;this.persist({...this.data,confirmed:cloud,draft:cloud.state,draftRows:cloud.rows,lastRefresh:new Date().toISOString()});this.status='Cloud connected';
 }catch(e){this.status=friendly(e);}finally{this.busy=false;this.onChange();}}
 async useRemote(){if(!this.unlocked||this.busy)throw Error('Unlock and finish cloud requests first');const cloud=await this.repo.loadLedger();if(!this.unlocked)throw Error('Signed out');this.persist({...this.data,archivedIntents:[...(this.data.archivedIntents||[]),{archivedAt:new Date().toISOString(),operations:this.data.queue}],queue:[],confirmed:cloud,draft:cloud.state,draftRows:cloud.rows,lastRefresh:new Date().toISOString()});this.status='Cloud connected';this.onChange();}
 rollback(){if(!this.unlocked)throw Error('Sign in before rollback');if(this.data.queue.length)throw Error('Pending changes retained; export pending intent and resolve it before rollback');this.storage.setItem(MODE,JSON.stringify({mode:'local'}));}
 async backup(){if(!this.unlocked)throw Error('Sign in before export');if(this.data.queue.length)throw Error('Reconcile pending changes before exporting a cloud backup');await this.refresh();if(this.data.queue.length)throw Error('Pending changes remain');const snapshot=this.data.confirmed;const b=await Backup.create(snapshot.state,id=>this.repo.getAttachment(id,snapshot));return {backup:b,cached:this.status!=='Cloud connected',lastRefresh:this.data.lastRefresh};}
}
