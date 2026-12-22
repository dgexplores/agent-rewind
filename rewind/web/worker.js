// Each request starts a fresh worker. Only committed IndexedDB records survive.
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('agent-rewind-v1', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('runs', {keyPath:'id'});
      request.result.createObjectStore('effects', {keyPath:'operation'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transact(db, storeName, method, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, method === 'put' ? 'readwrite' : 'readonly');
    const request = tx.objectStore(storeName)[method](value);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

async function snapshot(db, run) {
  if (!run) throw Error('Run missing. Start another workflow.');
  const effects = [];
  for (let i = 0; i < run.spec.steps.length; i++) {
    const row = await transact(db, 'effects', 'get', run.id + ':' + i);
    if (row) effects.push(row);
  }
  return {...run, effects};
}

// Fit a one-feature logistic classifier on illustrative historical decisions.
// The second classifier uses a local vote over the same training cases.
function compare(run) {
  const samples = [[3,0],[10,0],[17,0],[24,0],[29,0],[34,1],[39,0],[44,0],
    [48,1],[55,1],[62,1],[70,1],[82,1],[91,1],[98,1]];
  const risk = run.spec.input.risk;
  const scale = score => (score - 50) / 50;
  const sigmoid = x => 1 / (1 + Math.exp(-x));
  let bias = 0, weight = 0;
  for (let pass = 0; pass < 500; pass++) {
    let db = 0, dw = 0;
    for (const [score, review] of samples) {
      const error = sigmoid(bias + weight * scale(score)) - review;
      db += error;
      dw += error * scale(score);
    }
    bias -= db * 0.025;
    weight -= dw * 0.025;
  }
  const probability = sigmoid(bias + weight * scale(risk));
  const nearest = samples.sort((a,b) => Math.abs(a[0]-risk) - Math.abs(b[0]-risk)).slice(0,3);
  const votes = nearest.filter(pair => pair[1]).length;
  return {probability, votes, risk, nearest, logistic: probability >= 0.5 ? 'review' : 'proceed',
    knn: votes >= 2 ? 'review' : 'proceed'};
}

async function execute(db, message) {
  const {action, id, spec, crash} = message;
  if (action === 'history') {
    const runs = await transact(db,'runs','getAll',undefined);
    return runs.sort((a,b) => b.created-a.created).slice(0,30)
      .map(row => ({id:row.id,name:row.spec.name,phase:row.phase}));
  }
  let run = await transact(db,'runs','get',id);
  if (action === 'read') return snapshot(db,run);
  if (action === 'compare') return compare(run);
  if (action === 'start' && !run) {
    const choice = spec.input.risk <= 60 ? 'proceed' : 'review';
    run = {id,spec,created:Date.now(),phase:choice==='review'?'review':'ready',
      decision:{agent:'Risk limit 60',choice},outputs:[],events:[]};
    run.events.push({name:'Plan saved',at:new Date().toISOString()});
    await transact(db,'runs','put',run);
  }
  if (!run) throw Error('Run missing. Start another workflow.');
  while (run.phase === 'ready') {
    const index = run.outputs.length;
    const operation = id + ':' + index;
    const step = run.spec.steps[index];
    const effect = await transact(db,'effects','get',operation) || {
      operation,tool:step.tool,receipt:'RX-'+crypto.randomUUID().replaceAll('-','').slice(0,10).toUpperCase(),
      attempts:0,arguments:step.args
    };
    effect.attempts++;
    await transact(db,'effects','put',effect);
    if (crash && index === 0) {
      // Stop before acknowledgement. The caller terminates this worker and
      // opens a different worker to inspect what survived.
      self.postMessage({interrupted:true});
      self.close();
      return;
    }
    run.outputs.push({receipt:effect.receipt});
    run.events.push({name:step.tool,at:new Date().toISOString(),attempts:effect.attempts});
    if (run.outputs.length === run.spec.steps.length) run.phase='complete';
    await transact(db,'runs','put',run);
  }
  return snapshot(db,run);
}

self.onmessage = async ({data}) => {
  try {
    const db = await openDatabase();
    const result = await execute(db,data);
    if (result) self.postMessage({result});
  } catch (error) {
    self.postMessage({error:error.message});
  }
};
