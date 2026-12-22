// Two commits separate durable order intake from the recoverable report checkpoint.
function parse(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  if (lines.at(-1) === '') lines.pop();
  const fields = line => line.split(',').map(value => value.replace(/^"([^"]*)"$/, '$1'));
  if (fields(lines.shift() || '').join(',') !== 'order_id,amount_paise')
    throw Error('Expected header order_id,amount_paise.');
  if (!lines.length || lines.length > 10000) throw Error('Use 1 to 10,000 orders.');
  const seen = new Set();
  return lines.map((line, index) => {
    const [id, amount, extra] = fields(line);
    if (extra !== undefined || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(id) ||
        !/^[1-9][0-9]{0,11}$/.test(amount || ''))
      throw Error('Invalid ID or positive integer paise on line ' + (index + 2));
    if (seen.has(id)) throw Error('Repeated order ID on line ' + (index + 2));
    seen.add(id);
    return [id, Number(amount)];
  }).sort(([a],[b]) => a < b ? -1 : 1);
}

function openStore(training) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(training?'rewind-maple-v1':'rewind-orders-v1', 1);
    request.onupgradeneeded = () => {
      for (const name of ['orders','batches','state']) request.result.createObjectStore(name);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transaction(db, action, key, rows, filename, expected) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['orders','batches','state'], ['read','preview'].includes(action) ? 'readonly' : 'readwrite');
    const orders = tx.objectStore('orders');
    const batches = tx.objectStore('batches');
    const state = tx.objectStore('state');
    let result, failure;
    function abort(message) {
      failure = message;
      tx.abort();
    }
    tx.onabort = () => reject(Error(failure || 'Storage failed. Reload to check the saved batch.'));
    tx.oncomplete = () => resolve(result);
    if (action === 'clear') {
      orders.clear();
      batches.clear();
      state.clear();
      return;
    }
    const current = state.get('latest');
    current.onsuccess = () => {
      const latest = current.result;
      if (action === 'read') {
        const all=batches.getAll();
        all.onsuccess=()=> {
          result={latest,history:all.result.map(b=>({...b,pending:!!latest?.pending && latest.key===b.key})).sort((a,b)=>(b.created||0)-(a.created||0))};
        };
        return;
      }
      if (action === 'finish') {
        if (!latest || latest.key !== key) return abort('Batch changed. Reload this page.');
        result = {...latest, pending:false};
        batches.put({...result,repeated:false},key);
        state.put(result,'latest');
        return;
      }
      if (latest?.pending) return abort('Resume the interrupted import first. Refresh to see it.');
      if (action==='preview') {
        result={entries:[],expected:latest?.key||'',added:0,total:0};
        for (const [id,amount] of rows) {
          const lookup=orders.get(id);
          lookup.onsuccess=()=>{
            const saved=lookup.result;
            const decision=saved===undefined?'New':saved===amount?'Skip repeat':'Amount changed';
            result.entries.push([id,decision,amount,saved]);
            if(saved===undefined){result.added++;result.total+=amount;}
          };
        }
        return;
      }
      if(expected!==undefined && (latest?.key||'')!==expected) return abort('The register changed. Reload and review the file again.');
      const prior = batches.get(key);
      prior.onsuccess = () => {
        if (prior.result) {
          const count = orders.count();
          count.onsuccess = () => {
            result = {...prior.result, repeated:true, pending:false, count:count.result};
            state.put(result,'latest');
          };
          return;
        }
        const entries = [];
        let added = 0, total = 0;
        for (const [id, amount] of rows) {
          const lookup = orders.get(id);
          lookup.onsuccess = () => {
            if (lookup.result !== undefined && lookup.result !== amount)
              return abort('Amount conflict for ' + id + '. Entire batch rolled back.');
            const fresh = lookup.result === undefined;
            if (fresh) {
              orders.add(amount,id);
              added++;
              total += amount;
            }
            entries.push([id, amount, fresh ? 'inserted' : 'already_present']);
            if (entries.length === rows.length) {
              const count = orders.count();
              count.onsuccess = () => {
                result = {key,entries,added,total,count:count.result,pending:true,filename,created:Date.now()};
                batches.add(result,key);
                state.put(result,'latest');
              };
            }
          };
        }
      };
    };
  });
}

self.onmessage = async ({data}) => {
  try {
    const db = await openStore(data.training);
    if (['import','preview'].includes(data.action)) {
      if (data.file.size > 2000000) throw Error('File exceeds 2 MB.');
      const rows = parse(new TextDecoder('utf-8',{fatal:true}).decode(await data.file.arrayBuffer()));
      const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows)));
      const key = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
      const saved = await transaction(db,data.action,key,rows,data.file.name,data.expected);
      if(data.action==='preview')return self.postMessage({result:saved});
      if (saved.pending && data.crash) {
        self.postMessage({interrupted:true});
        self.close();
        return;
      }
      const result = saved.pending ? await transaction(db,'finish',key) : saved;
      self.postMessage({result});
    } else {
      self.postMessage({result:await transaction(db,data.action,data.key)});
    }
  } catch (error) {
    self.postMessage({error:error.message});
  }
};
