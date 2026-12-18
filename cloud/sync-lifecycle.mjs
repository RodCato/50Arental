// Web Locks are origin/profile-local. They never coordinate separate devices.
// Hold the editor only while foregrounded; queued contenders automatically retry.
export class SyncLifecycle {
 constructor({locks,visible,canRelease=()=>true,onLease=()=>{},sync,onError=()=>{},interval=60000}){
  Object.assign(this,{locks,visible,canRelease,onLease,sync,onError});this.held=false;this.hidden=false;this.stopped=false;this.failed=false;
  this.poll=setInterval(()=>this.wake(),interval);if(!locks){this.failed=true;onError(Error('Browser coordination unavailable'));}this.update();
 }
 update(){
  const wanted=!this.stopped&&!this.hidden&&this.visible();
  if(!wanted){this.pending?.abort();if(this.held&&this.canRelease())this.release?.();return;}
  if(this.held||this.pending||!this.locks||this.failed)return;
  const request=new AbortController();this.pending=request;
  this.locks.request('50a-cloud-editor',{signal:request.signal},async lock=>{
   if(request.signal.aborted||!this.visible()||this.hidden||this.stopped)return;
   this.held=true;
   try{await new Promise(resolve=>{this.release=()=>{this.held=false;this.release=null;this.onLease(false);resolve();};this.onLease(true);this.wake();});}
   finally{if(this.held)this.release?.();this.held=false;}
  }).catch(e=>{if(e.name!=='AbortError'){this.failed=true;this.onError(e);}}).finally(()=>{if(this.pending===request)this.pending=null;this.update();});
 }
 wake(){this.update();if(this.stopped||this.hidden||!this.visible())return;clearTimeout(this.timer);this.timer=setTimeout(()=>{if(this.held&&this.visible()&&!this.hidden)Promise.resolve().then(()=>this.sync()).catch(this.onError);},100);}
 hide(){this.hidden=true;clearTimeout(this.timer);this.update();}
 show(){this.hidden=false;this.failed=false;this.wake();}
 stop(){this.stopped=true;clearInterval(this.poll);clearTimeout(this.timer);this.update();}
}
