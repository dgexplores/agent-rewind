const byId = id => document.getElementById(id);
const $ = byId;
let training=localStorage.getItem('rewind-store')!=='local', busy=false, latest, history=[];
const urls=[];
$('store').value=training?'training':'local';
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
    job.postMessage({...data,training});
  });
}
const rupees=paise=>money.format(paise/100);
function node(tag,text){
  const n=document.createElement(tag); n.textContent=text;return n;
}
function row(parent,cells){
  const tr=document.createElement('tr');
  tr.append(...cells.map(x=>node('td',x)));parent.append(tr);
}
function csv(link,name,rows){
  const data=rows.map(r=>r.join(',')).join('\r\n')+'\r\n';
  const url=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));
  urls.push(url); link.href=url;link.download=name+'.csv';
}
async function example(evening=false){
  const response=await fetch(evening?'overlap.csv':'orders.csv');
  if(!response.ok)throw Error('Unable to load the store export. Check your connection and retry.');
  return new File([await response.blob()],evening?'Evening orders.csv':'Morning orders.csv');
}
async function refresh(){
  const result=(await worker({action:'read'})).result;
  latest=result.latest; history=result.history;
  urls.splice(0).forEach(u=>URL.revokeObjectURL(u));
  const register=new Map();
  let skipped=0,total=0;
  $('history').replaceChildren();
  for(const b of history){
    const name=b.filename||'Import '+b.key.slice(0,8);
    const item=document.createElement('div');
    item.append(node('b',name),node('p',b.added+' new · '+(b.entries.length-b.added)+' skipped · '+rupees(b.total)));
    if(b.created)item.append(node('p',new Date(b.created).toLocaleString()));
    if(b.pending)item.append(node('strong','Report unfinished'));
    else {
      const link=node('a','Download report ↓');
      csv(link,'reconciliation-'+b.key.slice(0,12),[['order_id','amount_paise','result'],...b.entries]);
      item.append(link);
    }
    $('history').append(item);
    for(const [id,amount,status] of b.entries){
      if(status==='inserted'){
        register.set(id,[name,amount]);total+=amount;
      }else skipped++;
    }
  }
  const saved=Array.from(register).sort(([a],[b])=>a.localeCompare(b));
  $('rows').replaceChildren();
  for(const [id,[name,amount]] of saved.slice(0,100))row($('rows'),[id,name,rupees(amount)]);
  $('register').hidden=!saved.length;
  if(saved.length)csv($('register'),'order-register',[['order_id','amount_paise'],...saved.map(([id,[,value]])=>[id,value])]);
  $('count').textContent=register.size;
  $('total').textContent=rupees(total);
  $('skipped').textContent=skipped;
  $('ready').textContent=history.filter(b=>!b.pending).length;
  $('summary').textContent=!saved.length?'Choose your first file to start a register.':saved.length>100?'First 100 orders shown. Export for the complete register.':'Only the first copy of each order counts towards sales.';
  $('custom').hidden=training;
  $('clear').textContent=training?'Restart training':'Clear my local records';
  $('intro').textContent=training?'You manage a shop that sends two order files each day. Finish the morning report, then check the evening sales.':'Match order exports from one store. Existing sales stay in the register when you import another file.';
  const step=latest?.pending?
    ['ACTION NEEDED','Orders saved. Report unfinished.',latest.count+' orders are safe. Finish the report without importing the same orders again.','Finish report']:
    !training?['YOUR FILES','Check an order file','Choose a CSV to preview new sales, repeats and conflicting amounts before saving.','Review selected file']:
    !latest?['START OF SHIFT','Open the morning file','Save three orders and stop before the report is written.','Start morning import']:
    history.length===1?['NEXT FILE','Check the evening sales','Two rows arrived. One order was already in the morning file. Review both before saving.','Review evening file']:
    ['RECONCILED','Four sales from five rows','Order WEB-1802 appeared twice. Only the new ₹250 sale was added to the morning total.','Download closing report'];
  ['phase','task','hint','primary'].forEach((id,i)=>$(id).textContent=step[i]);
  $('action').classList.toggle('done',training&&history.length===2&&!latest?.pending);
}
function lock(value){
  busy=value;
  for(const id of ['primary','clear','store','file','interrupt'])$(id).disabled=value;
  $('primary').disabled=value||(!training&&!latest?.pending&&!$('file').files.length);
}
async function run(fn){
  if(busy)return;
  lock(true);$('message').textContent='';
  try{await fn()}catch(err){$('message').textContent=err.message}
  finally{lock(false)}
}
async function start(){
  await refresh();
  if(training&&!latest){
    await worker({action:'import',crash:true,file:await example(),expected:''});
    await refresh();
    $('message').textContent='The morning import stopped just after saving. You can refresh this page without losing orders.';
  }
}
async function review(file,crash){
  const plan=(await worker({action:'preview',file})).result;
  const conflict=plan.entries.find(r=>r[1]==='Amount changed');
  $('proposal').textContent=file.name;
  $('impact').textContent=conflict?'Import paused. No records will change.':plan.added+' new orders · '+(plan.entries.length-plan.added)+' repeats · '+rupees(plan.total)+' to add';
  $('preview').replaceChildren();
  for(const [id,status,amount] of plan.entries.slice(0,100))row($('preview'),[id,status,rupees(amount)]);
  $('warning').textContent=conflict?conflict[0]+' is saved at '+rupees(conflict[3])+', but this file says '+rupees(conflict[2])+'. Check the source and upload a corrected file.':
    (plan.entries.length>100?'First 100 rows shown. ':'')+(crash?'The worker will stop after saving. Finish the report when you return.':'Matching orders will be skipped.');
  $('approve').hidden=!!conflict;
  const accepted=await RewindGate.requestApproval(file.name,()=>new Promise(resolve=>{
    const dialog=$('review');
    dialog.returnValue='reject';
    dialog.onclose=()=>resolve(!conflict&&dialog.returnValue==='approve');
    dialog.showModal();
  }));
  if(!accepted){$('message').textContent='No changes made.';return}
  const reply=await worker({action:'import',file,crash,expected:plan.expected});
  $('file').value='';$('interrupt').checked=false;
  await refresh();
  $('message').textContent=reply.interrupted?'Orders saved. Resume now or come back after a refresh.':latest.repeated?'This file was already imported. No new sales recorded.':'Import complete. Download the report in Import history.';
}
$('primary').onclick=()=>run(async()=>{
  if(latest?.pending){
    await worker({action:'finish',key:latest.key});
    await refresh();$('message').textContent='Report ready. No orders were imported again.';return;
  }
  if(training&&history.length>=2){$('register').click();return}
  if(training&&!latest){await start();return}
  await review(training?await example(true):$('file').files[0],!training&&$('interrupt').checked);
});
$('store').onchange=()=>run(async()=>{
  training=$('store').value==='training';
  localStorage.setItem('rewind-store',$('store').value);
  $('file').value='';$('interrupt').checked=false;await start();
});
$('file').onchange=()=>{lock(false);$('message').textContent=''};
$('clear').onclick=()=>run(async()=>{
  if(!training&&!confirm('Delete orders and reports in My order files on this device?'))return;
  await worker({action:'clear'});$('file').value='';await start();
});
run(start);
