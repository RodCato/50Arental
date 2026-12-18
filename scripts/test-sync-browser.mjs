// Independent disposable Android-sized profiles + one synthetic ledger. No production access.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {baselineFixture} from '../tests/cloud-fixture.mjs';
import {fromCloud} from '../cloud/ledger-model.mjs';
import {CURRENT_CONTRACT} from '../cloud/contract.mjs';
import {navigateTo} from '../tests/navigation.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const snapshot=await baselineFixture();snapshot.state=fromCloud(snapshot,snapshot.owner);
const original=structuredClone(snapshot),receipts=new Map();let writes=0,dropNext=false,browser;
const bundle=await build({stdin:{contents:`import {cutoverUI} from './cloud/cutover-ui.mjs';cutoverUI(window.testClient);`,resolveDir:process.cwd()},bundle:true,write:false,format:'iife',platform:'browser'});
const server=createServer(async(req,res)=>{try{
 if(req.url==='/__rpc'){let body='';for await(const chunk of req)body+=chunk;const {name,args}=JSON.parse(body);let result;
 if(name==='ledger_capabilities')result={data:CURRENT_CONTRACT};
 else if(name==='ledger_read')result={data:snapshot};
 else if(name==='ledger_apply'){
  const payload=JSON.stringify(args.changes),prior=receipts.get(args.operation_id);
  if(prior){assert.equal(prior.payload,payload);result={data:prior.ack};}
  else if(args.expected_revision!==snapshot.revision)result={error:{code:'40001'}};
  else{for(const [table,c]of Object.entries(args.changes)){snapshot.rows[table]=snapshot.rows[table].filter(r=>!c.remove.includes(r.id??r.owner_id));for(const row of c.put){const i=snapshot.rows[table].findIndex(r=>(r.id??r.owner_id)===(row.id??row.owner_id));const next={...(i<0?{}:snapshot.rows[table][i]),...row};if(i<0)snapshot.rows[table].push(next);else snapshot.rows[table][i]=next;}}snapshot.revision=crypto.randomUUID();writes++;const ack={revision:snapshot.revision};receipts.set(args.operation_id,{payload,ack});result={data:ack};if(dropNext){dropNext=false;req.socket.destroy();return;}}
 }else throw Error('Unexpected synthetic RPC');
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));return;
 }
 const path=new URL(req.url,'http://localhost').pathname;if(path.includes('..'))throw Error();res.setHeader('Content-Type',path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html');res.end(path==='/cloud-foundation.js'?bundle.outputFiles[0].contents:await readFile('dist'+(path==='/'?'/index.html':path)));
}catch{res.writeHead(500);res.end('Synthetic test server error');}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
const errors=[];
async function profile(){const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});await c.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 await c.addInitScript(({snapshot,origin})=>{
  if(location.origin!==origin)return;
  if(!localStorage.getItem('50a-data-mode')){localStorage.setItem('fiftyA-ledger-v1','synthetic local recovery sentinel');localStorage.setItem('50a-data-mode',JSON.stringify({mode:'cloud',owner:snapshot.owner}));localStorage.setItem('50a-cloud:'+snapshot.owner,JSON.stringify({owner:snapshot.owner,confirmed:snapshot,draft:snapshot.state,draftRows:snapshot.rows,queue:[],recoveryId:'synthetic'}));}
  // Accelerate only the production 60-second foreground poll in this isolated test.
  const interval=window.setInterval;window.setInterval=(f,ms,...args)=>interval(f,ms===60000?500:ms,...args);
  window.testHidden=false;Object.defineProperty(document,'visibilityState',{get:()=>window.testHidden?'hidden':'visible'});
  window.hideApp=()=>{window.testHidden=true;document.dispatchEvent(new Event('visibilitychange'));};window.resumeApp=()=>{window.testHidden=false;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));};
  let user={id:snapshot.owner};const callbacks=[];window.testIdentity=u=>{user=u;callbacks.forEach(cb=>cb('TEST',u?{user:u}:null));};
  window.testClient={supabaseUrl:'https://synthetic.invalid',storage:{from:()=>({})},auth:{getUser:async()=>{if(sessionStorage.getItem('offline'))throw Object.assign(Error('offline'),{name:'AuthRetryableFetchError'});return {data:{user}};},getSession:async()=>({data:{session:{user}}}),onAuthStateChange:cb=>callbacks.push(cb)},rpc:async(name,args)=>{if(sessionStorage.getItem('offline'))throw Error('offline');return(await fetch('/__rpc',{method:'POST',body:JSON.stringify({name,args})})).json();}};
 },{snapshot:original,origin});c.on('page',p=>{p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());});return c;}
async function open(c){const p=await c.newPage();await p.goto(origin);await synced(p);return p;}
async function synced(p){await p.waitForFunction(()=>document.querySelector('.cloud-sync-indicator')?.textContent==='Synced');}
async function gallons(p,n){await p.waitForFunction(n=>Number(document.querySelector('#paybackGallons').textContent)===n,n);}
async function hidden(p){await p.evaluate(()=>hideApp());}
async function resumed(p){await p.evaluate(()=>resumeApp());await synced(p);}
async function expense(p,amount){await navigateTo(p,'[data-tab=monthly]');await p.locator('#addTransactionBtn').click();await p.locator('#transactionForm [name=merchant]').fill('Synthetic sync expense');await p.locator('#lineItems [data-field=name]').fill('Synthetic purchase');await p.locator('#lineItems [data-field=amount]').fill(amount);await p.locator('#transactionForm [type=submit]').click();}
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROME_EXECUTABLE?{executablePath:process.env.CHROME_EXECUTABLE}:{})});
 const motoContext=await profile(),oneplusContext=await profile(),moto=await open(motoContext),oneplus=await open(oneplusContext);
 await moto.evaluate(()=>{window.sameRevisionRenders=0;window.addEventListener('ledger-rendered',()=>sameRevisionRenders++);});await moto.waitForTimeout(1200);assert.equal(await moto.evaluate(()=>sameRevisionRenders),0);console.log('PASS unchanged polling avoids ledger/image rerenders');
 await hidden(oneplus);await moto.locator('#addGallonBtn').click();await synced(moto);await resumed(oneplus);await gallons(oneplus,28);assert.equal(snapshot.rows.water_events.length,28);console.log('PASS Moto → OnePlus Waterdrop on resume, independent profile locks');
 await hidden(moto);await expense(oneplus,'1.23');await synced(oneplus);await resumed(moto);await moto.waitForFunction(()=>LedgerApp.get().transactions.some(t=>t.merchant==='Synthetic sync expense'));assert.equal(snapshot.rows.transactions.length,10);assert.equal(snapshot.rows.transaction_items.find(i=>i.description==='Synthetic purchase').amount,1.23);console.log('PASS OnePlus → Moto expense on resume');
 await navigateTo(oneplus,'[data-tab=overview]');await oneplus.locator('#addGallonBtn').click();await gallons(moto,29);console.log('PASS foreground fallback polling catches newer revision without Settings');
 await hidden(oneplus);await moto.evaluate(()=>sessionStorage.setItem('offline','1'));await moto.locator('#addGallonBtn').click();await moto.waitForFunction(()=>document.querySelector('.cloud-sync-indicator').textContent==='Offline — changes saved locally');await moto.reload();await moto.waitForFunction(()=>CloudLedger?.view()?.settings.waterdropPayback.gallonsLogged===30);await expense(moto,'2.34');await moto.waitForFunction(()=>document.querySelector('.cloud-sync-indicator').textContent==='Offline — changes saved locally');assert.equal(snapshot.rows.water_events.length,29);assert.equal(snapshot.rows.transactions.length,10);
 await moto.evaluate(()=>{sessionStorage.removeItem('offline');window.dispatchEvent(new Event('online'));});await synced(moto);await resumed(oneplus);await gallons(oneplus,30);assert.equal(snapshot.rows.transactions.length,11);console.log('PASS offline gallon + expense survive reload/session restoration and replay once on reconnect');
 dropNext=true;await navigateTo(moto,'[data-tab=overview]');const before=writes;await moto.locator('#addGallonBtn').click();await moto.waitForFunction(()=>document.querySelector('.cloud-sync-indicator').textContent==='Synced');await gallons(oneplus,31);assert.equal(writes,before+1);assert.equal(snapshot.rows.water_events.length,31);console.log('PASS lost acknowledgement retries stable operation ID without duplicate');
 await synced(moto);await synced(oneplus);const tx=snapshot.rows.transactions.find(t=>t.merchant==='Synthetic sync expense').id;
 await moto.evaluate(id=>openEditTransaction(id),tx);await oneplus.evaluate(id=>openEditTransaction(id),tx);await moto.locator('#lineItems [data-field=amount]').fill('3.45');await oneplus.locator('#lineItems [data-field=amount]').fill('4.56');await moto.locator('#transactionForm [type=submit]').click();await synced(moto);
 assert.equal(await oneplus.locator('#lineItems [data-field=amount]').inputValue(),'4.56');await oneplus.locator('#transactionForm [type=submit]').click();await oneplus.waitForFunction(()=>document.querySelector('.cloud-sync-indicator').textContent==='Attention required');assert.equal(snapshot.rows.transaction_items.find(i=>i.transaction_id===tx).amount,3.45);assert.equal(await oneplus.evaluate(owner=>JSON.parse(localStorage.getItem('50a-cloud:'+owner)).queue.length,snapshot.owner),1);
 await navigateTo(oneplus,'[data-tab=settings]');await oneplus.getByRole('button',{name:'Use cloud version; archive pending intent',exact:true}).click();await synced(oneplus);assert(await oneplus.evaluate(owner=>JSON.parse(localStorage.getItem('50a-cloud:'+owner)).archivedIntents.length===1,snapshot.owner));console.log('PASS concurrent edit preserves remote value and local intent; explicit resolution archives intent');
 // Same profile: a background holder relinquishes the real Web Lock; BFCache-style resume reacquires it.
 await hidden(oneplus);await hidden(moto);const sibling=await open(motoContext);await hidden(sibling);await resumed(moto);await hidden(moto);await resumed(sibling);await sibling.locator('#addGallonBtn').click();await synced(sibling);await hidden(sibling);await resumed(moto);await gallons(moto,32);console.log('PASS same-browser lock handoff and repeated resume recover without closing/reloading tabs');
 await moto.reload();await synced(moto);await gallons(moto,32);assert.equal(await moto.evaluate(()=>localStorage.getItem('fiftyA-ledger-v1')),'synthetic local recovery sentinel');
 assert.equal(new Set(snapshot.rows.water_events.map(r=>r.id)).size,snapshot.rows.water_events.length);for(const [table,rows]of Object.entries(original.rows))for(const row of rows)assert.deepEqual(snapshot.rows[table].find(r=>(r.id??r.owner_id)===(row.id??row.owner_id)),row,`Original ${table} record changed`);for(const width of [320,390,1280]){await moto.setViewportSize({width,height:844});assert(await moto.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert(await moto.locator('.cloud-sync-indicator').isVisible());}assert.deepEqual(errors,[]);console.log('PASS reload catch-up, stable IDs, original data retained and zero uncaught errors');
 await motoContext.close();await oneplusContext.close();
}finally{await browser?.close();await new Promise(r=>server.close(r));}
