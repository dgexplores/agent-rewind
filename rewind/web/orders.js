const byId = id => document.getElementById(id);
let batch, url, busy;
const money = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
function worker(data) {
  return new Promise((resolve,reject) => {
    const job = new Worker('order-worker.js');
    job.onerror = () => {
      job.terminate();
      reject(Error('Worker unavailable. Enable browser storage and reload.'));
    };
    job.onmessage = ({data}) => {
      job.terminate();
      if (data.error) reject(Error(data.error));
      else resolve(data);
    };
    job.postMessage(data);
  });
}
function controls() {
  const pending = batch?.pending;
  byId('file').disabled = busy || !!pending;
  byId('primary').textContent = pending ? 'Resume & build report' : 'Import & simulate crash';
  byId('primary').disabled = busy || (!pending && !byId('file').files.length);
  byId('normal').hidden = !!pending;
  byId('normal').disabled = busy || !byId('file').files.length;
  byId('clear').disabled = busy || !batch;
}
function render() {
  const entries = batch?.entries || [];
  const added = batch?.repeated ? 0 : batch?.added || 0;
  byId('phase').textContent = !batch ? 'Ready' : batch.pending ? 'Interrupted' : batch.repeated ? 'Replay' : 'Complete';
  byId('total').textContent = money.format(batch && !batch.repeated ? batch.total/100 : 0) + ' added';
  byId('summary').replaceChildren();
  for (const [name,value] of Object.entries({'File rows':entries.length,'New orders':added,
      'Skipped':entries.length-added,'Register size':batch?.count || 0})) {
    const row = document.createElement('div');
    const label = document.createElement('dt');
    const count = document.createElement('dd');
    label.textContent = name;
    count.textContent = value;
    row.append(label,count);
    byId('summary').append(row);
  }
  byId('batch').textContent = batch ? 'Batch ' + batch.key.slice(0,12) : '';
  byId('message').textContent = !batch ? '' : batch.pending ?
    'Orders saved. The worker stopped before creating the report. Refresh the page, then resume without selecting a file.' :
    batch.repeated ? 'Already imported. No new orders. Download the original report below.' :
    'Import complete. Your reconciliation report is ready.';
  byId('hint').textContent = batch?.entries.some(row => row[2] === 'already_present') ? 'Open the report to see which IDs were already in the register.' : batch?.pending ? 'Remember the batch ID and register size. Recovery should preserve both.' :
    batch ? 'Next, try the overlapping batch. Only new orders should be added.' :
    'Start with the sample CSV. Choose “Import & simulate crash” to stop after saving the orders. Use “Import normally” for an uninterrupted import.';
  const csv = ['order_id,amount_paise,result',...entries.map(row => row.join(','))].join('\r\n')+'\r\n';
  byId('rows').textContent = batch ? csv : 'No orders yet.';
  if (url) URL.revokeObjectURL(url);
  const link = byId('download');
  link.hidden = !batch || batch.pending;
  if (!link.hidden) {
    url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    link.href = url;
    link.download = 'reconciliation-'+batch.key.slice(0,12)+'.csv';
  }
}
async function act(action,crash=false) {
  if (busy) return;
  busy = true;
  controls();
  try {
    if (action === 'import') {
      const file = byId('file').files[0];
      const accepted = await RewindGate.requestApproval(file.name, name => new Promise(resolve => {
        const dialog = byId('review');
        dialog.returnValue = 'reject';
        byId('proposal').textContent = name + ' · ' + file.size + ' bytes · ' +
          (crash ? 'Simulate a crash after saving.' : 'Save and build the report.');
        dialog.onclose = () => resolve(dialog.returnValue === 'approve');
        dialog.showModal();
      }));
      if (!accepted) {
        byId('message').textContent = 'Rejected. No orders were written.';
        return;
      }
    }
    const reply = await worker({action,crash,key:batch?.key,file:byId('file').files[0]});
    batch = reply.interrupted ? (await worker({action:'read'})).result : reply.result;
    if (action !== 'read') byId('file').value = '';
    render();
  } catch (error) {
    byId('message').textContent = error.message;
    byId('download').hidden = true;
  } finally {
    busy = false;
    controls();
  }
}
byId('file').onchange = () => {
  controls();
  if (byId('file').files.length) {
    byId('download').hidden = true;
    byId('message').textContent = 'File selected. Choose an import option above.';
  } else render();
};
byId('primary').onclick = () => act(batch?.pending ? 'finish' : 'import',true);
byId('normal').onclick = () => act('import');
byId('clear').onclick = () => {
  if (confirm('Delete all browser order records and saved reports?')) act('clear');
};
act('read');
