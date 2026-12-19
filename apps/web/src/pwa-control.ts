/** Reclaim a document whose navigation began before first activation finished. */
export function requestWorkerControl(registration:ServiceWorkerRegistration,container:Pick<ServiceWorkerContainer,'controller'>=navigator.serviceWorker):void {
 if(container.controller)return;const worker=registration.active??registration.installing;if(!worker)return;
 const claim=()=>{
  if(worker.state==='activated'||worker.state==='redundant')worker.removeEventListener('statechange',claim);
  if(worker.state==='activated'&&!container.controller)try{worker.postMessage({type:'MISE_CLAIM_CLIENT'});}catch{/* Keep the offline/backup fallback if the browser has stopped this worker. */}
 };
 if(worker.state==='activated')claim();else if(worker.state!=='redundant')worker.addEventListener('statechange',claim);
}

/** Only the requesting tab reloads. Stop listening if the worker never answers. */
export function activateUpdate(
  container: Pick<ServiceWorkerContainer,'getRegistration'|'addEventListener'|'removeEventListener'>,
  timeout = 15000,
): Promise<boolean> {
  return new Promise(resolve => {
    let done = false;
    const finish = (activated: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      container.removeEventListener('controllerchange', changed);
      resolve(activated);
    };
    const changed = () => finish(true);
    const timer = setTimeout(() => finish(false), timeout);
    container.addEventListener('controllerchange', changed);
    void (async () => {
      try {
        const registration = await container.getRegistration();
        if (done) return;
        if (registration?.waiting) registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        else finish(!!registration?.active); // Another tab may have activated it.
      } catch { finish(false); }
    })();
  });
}
