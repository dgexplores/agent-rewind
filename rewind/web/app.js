const el = id => document.getElementById(id);
const browserMode = location.hostname.endsWith('.github.io') || location.search === '?browser';

function workerCall(message) {
  return new Promise((resolve,reject) => {
    const worker = new Worker('worker.js');
    worker.onerror = () => {
      worker.terminate();
      reject(Error('Worker unavailable. Reload the page and allow site storage.'));
    };
    worker.onmessage = ({data}) => {
      worker.terminate();
      if (data.error) reject(Error(data.error));
      else resolve(data);
    };
    worker.postMessage(message);
  });
}

async function dispatch(action, body = {}) {
  const message = {action,...body};
  return navigator.locks.request('rewind:'+body.id, async () => {
    const reply = await workerCall(message);
    if (reply.interrupted) return (await workerCall({action:'read',id:body.id})).result;
    return reply.result;
  });
}

let catalog, evaluation, scenario = 'refund',
  run, comparison, busy = false;
let requestId = crypto.randomUUID();
async function json(path, body) {
  const response = await fetch(path, body ? {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  } : {});
  if (!response.ok) throw new Error(
    'Request failed. Check the server and reopen the run from Recent runs.');
  return response.json();
}

function node(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function line(title, detail, type) {
  const item = document.createElement('li');
  item.dataset.icon = type === 'ok' ? '✓' : type === 'stop' ? '!' : '·';
  item.className = type;
  item.append(node('b', title), node('span', detail));
  el('trace').append(item);
}

function field(label, value) {
  const row = document.createElement('div');
  row.append(node('dt', label), node('dd', value));
  el('receipt').append(row);
}

function reset(key) {
  scenario = key;
  if (browserMode) {
    el('risk').value = catalog.cases[key].input.risk;
    el('score').textContent = el('risk').value;
  }
  requestId = crypto.randomUUID();
  run = comparison = null;
  el('history').value = '';
  el('error').textContent = '';
  render();
}

let languageWorker, pendingRun, deadline;
function stopInference() {
  clearTimeout(deadline);
  languageWorker?.terminate();
  languageWorker = pendingRun = null;
  el('infer').textContent = 'Compare with live LLM';
}

function startInference() {
  if (pendingRun) {
    stopInference();
    el('inference').textContent = 'Cancelled. You can retry the comparison.';
    return;
  }
  const current = run;
  pendingRun = current.id;
  const status = el('inference');
  status.textContent = 'Loading SmolLM2 in this browser…';
  el('infer').textContent = 'Cancel inference';
  function failed() {
    stopInference();
    status.textContent = 'SmolLM2 unavailable. Check your connection and available memory, then retry.';
  }
  deadline = setTimeout(failed, 240000);
  try {
    languageWorker ??= new Worker('language.js');
    languageWorker.onerror = failed;
    languageWorker.onmessage = ({data}) => {
      if (run?.id !== current.id) return;
      if (data.error) return failed();
      if ('progress' in data) {
        status.textContent = 'Loading weights · '+data.progress+' / 182 MB';
        return;
      }
      if (data.running) {
        status.textContent = 'Generating a decision on this device…';
        return;
      }
      clearTimeout(deadline);
      pendingRun = null;
      el('infer').textContent = 'Run LLM again';
      const expected = current.spec.input.risk > 30 ? 'REVIEW' : 'PROCEED';
      const answer = data.text.toUpperCase();
      const verdict = ['REVIEW','PROCEED'].includes(answer)
        ? (answer === expected ? 'Matches' : 'Disagrees with') + ' the stricter rule.'
        : 'Unrecognized response. No decision accepted.';
      status.replaceChildren(node('b','SmolLM2-135M → '+(data.text || '(empty)')),
        node('p','Original → '+current.decision.choice+' · Risk limit 30 → '+expected),
        node('p',verdict+' No tools called.'));
    };
    languageWorker.postMessage(current.spec.input);
  } catch {
    failed();
  }
}
el('infer').onclick = startInference;

function render() {
  const spec = run?.spec || structuredClone(catalog.cases[scenario]);
  if (!run && browserMode) spec.input.risk = Number(el('risk').value);
  el('switcher').value = scenario;
  el('riskControl').hidden = !browserMode || Boolean(run);
  const first = run?.effects[0];
  const count = run?.outputs.length || 0;
  const phase = run?.phase || 'idle';
  const review = spec.input.risk > 60;
  const paused = phase === 'ready';
  const done = phase === 'complete';
  const settled = done || phase === 'review';
  el('genai').hidden = !browserMode || !settled;
  if (el('genai').dataset.run !== (run?.id || '')) {
    if (pendingRun) stopInference();
    el('genai').dataset.run = run?.id || '';
    el('infer').textContent = 'Compare with live LLM';
    el('inference').textContent = 'SmolLM2 · First use loads 182 MB of weights. Runs on your device.';
  }
  for (const button of el('cases').children) {
    button.setAttribute('aria-pressed', button.dataset.key === scenario);
  }
  el('subject').textContent = spec.input.subject;
  el('state').dataset.phase = phase;
  el('state').textContent = {
    idle: 'Ready',
    ready: 'Interrupted',
    complete: 'Complete',
    review: 'Review needed'
  } [phase];
  el('intro').textContent = paused ?
    (first ?
      'The tool committed its action. The worker stopped before saving the receipt. Resume to reconcile the two records.' :
      'The plan is saved. Resume to run the first outstanding step.') :
    done ?
    'Every step is checkpointed. Compare alternative decisions on the saved input without calling any tools.' :
    review ?
    'This request exceeds the policy limit. The planner routes it to a human before any tool runs.' :
    'What if the worker stops just after “' + spec.steps[0].tool +
    '” succeeds? Try the crash and check the receipt.';
  el('trace').replaceChildren();
  line('Evaluate the request', 'Risk score ' + spec.input.risk + ' · Automatic approval up to 60', run ?
    'ok' : '');
  spec.steps.forEach((step, index) => {
    const effect = run?.effects.find(e => e.tool === step.tool);
    if (index < count) {
      line(step.tool, (effect?.attempts > 1 ? 'Original receipt recovered' : 'Checkpoint saved') +
        ' · ' + run.outputs[index].receipt, 'ok');
    } else if (effect) {
      line(step.tool, 'Receipt issued · Checkpoint missing', 'stop');
    } else {
      line(step.tool, phase === 'review' ? 'Held for review' : index ?
        'Waiting for the previous checkpoint' : 'Awaiting policy decision', '');
    }
  });
  el('amount').textContent = spec.input.effect;
  el('stamp').textContent = first ? 'Recorded' : 'Preview';
  el('receipt').replaceChildren();
  field('First tool', spec.steps[0].tool);
  field('Attempts', first?.attempts || 0);
  field('Actions recorded', run?.effects.filter(e => e.tool === spec.steps[0].tool).length || 0);
  field('Checkpoints', count + ' / ' + spec.steps.length);
  el('code').textContent = first?.receipt || 'No receipt yet';
  el('insight').textContent = first?.attempts > 1 ?
    'Same operation key, same receipt. The first tool saw ' + first.attempts +
    ' attempts and stored one effect.' :
    paused ?
    'The provider ledger survives a worker crash. The next attempt uses the same operation key.' :
    done ? 'A clean run saved each receipt on the first attempt.' :
    review ? 'Review is a terminal decision in this demo. No privileges are granted.' :
    'Watch the receipt ID. It should stay the same after recovery, even when the attempt count goes up.';
  el('primary').textContent = paused ? 'Resume workflow' : settled ? 'Compare decisions' : review ?
    'Evaluate request' : 'Run & crash worker';
  el('secondary').textContent = run ? 'New run' : 'Run normally';
  el('secondary').hidden = !run && review;
  el('comparison').hidden = !comparison;
  if (comparison && browserMode) {
    const {logistic, knn, probability, votes, risk} = comparison;
    const different = logistic !== knn;
    el('comparison').className = different ? 'mismatch' : '';
    el('comparison').replaceChildren(
      node('b',different ? 'The models disagree' : 'Both models choose ' + logistic),
      node('p','Risk '+risk+' · Original policy → '+run.decision.choice),
      node('p','Logistic regression → '+logistic+' · '+(probability*100).toFixed(1)+'% review score'),
      node('p','3 nearest neighbors → '+knn+' · '+votes+' of 3 voted for review'),
      node('small','Live in this browser · 15 synthetic examples · No action calls')
    );
  } else if (comparison) {
    const {
      original,
      candidate
    } = comparison;
    const sample = evaluation[scenario];
    const model = catalog.model ? candidate : sample.candidate;
    const matches = model.choice === sample.expected;
    const label = catalog.model ? 'Local model' : 'Recorded model';
    el('comparison').replaceChildren(
      node('b', matches ? 'Model agrees with the stricter policy' :
        'Model disagrees with the stricter policy'),
      node('p', original.agent + ' → ' + original.choice + '   /   Risk limit 30 → ' + sample.expected),
      node('p', label + ' · ' + model.agent + ' → ' + model.choice),
      node('small', 'Read-only comparison · No action tools called')
    );
    el('comparison').className = matches ? '' : 'mismatch';
  }
  el('raw').textContent = JSON.stringify(comparison ? {...run, comparison} : run || spec, null, 2);
  el('announce').textContent = comparison ? el('comparison').innerText : el('state').textContent + ' · ' +
    el('insight').textContent;
  if (run && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const target = comparison ? el('comparison') : el('trace');
    target.animate([{
      opacity: 0.5,
      transform: 'translateY(4px)'
    }, {
      opacity: 1,
      transform: 'none'
    }], {
      duration: 220,
      easing: 'ease-out'
    });
  }
}
async function perform(action) {
  if (busy) return;
  busy = true;
  el('error').textContent = '';
  const focus = document.activeElement;
  const previousLabel = el('primary').textContent;
  el('primary').textContent = 'Working…';
  el('primary').setAttribute('aria-busy', 'true');
  document.querySelectorAll('button,select,input').forEach(b => b.disabled = true);
  try {
    await action();
    render();
  } catch (error) {
    el('primary').textContent = previousLabel;
    el('error').textContent = error.message;
  } finally {
    busy = false;
    el('primary').removeAttribute('aria-busy');
    document.querySelectorAll('button,select,input').forEach(b => b.disabled = false);
    if (focus && document.activeElement === document.body) focus.focus({
      preventScroll: true
    });
  }
}
async function historyList() {
  const history = browserMode ? await dispatch('history') : (await json('/api')).history;
  el('history').replaceChildren(new Option('Recent runs', ''));
  for (const item of history) {
    el('history').add(new Option(item.name + ' · ' + item.id.slice(0, 6), item.id));
  }
  el('history').value = run?.id || '';
}
async function start(crash) {
  const spec = structuredClone(catalog.cases[scenario]);
  if (browserMode) spec.input.risk = Number(el('risk').value);
  run = browserMode ? await dispatch('start',{id:requestId,spec,crash}) :
    await json('/api/start', {
      id: requestId,
      scenario,
      crash
    });
  await historyList();
}
el('primary').onclick = () => perform(async () => {
  if (!run) return start(true);
  if (run.phase === 'ready') {
    run = browserMode ? await dispatch('resume',{id:run.id}) : await json('/api/resume', {
      id: run.id
    });
    return historyList();
  }
  comparison = browserMode ? await dispatch('compare',{id:run.id}) :
    await json('/api/compare', {
      id: run.id,
      model: Boolean(catalog.model)
    });
});
el('secondary').onclick = () => perform(() => run ? reset(scenario) : start(false));
el('history').onchange = () => perform(async () => {
  if (!el('history').value) return reset(scenario);
  run = browserMode ? await dispatch('read',{id:el('history').value}) : await json('/api/run/' + el('history').value);
  comparison = null;
  scenario = Object.keys(catalog.cases).find(key => catalog.cases[key].name === run.spec.name);
});
el('switcher').onchange = event => reset(event.target.value);
async function init() {
  if (browserMode) {
    catalog = await json('cases.json');
    el('mode').textContent = 'Live browser lab';
    el('context').textContent = 'Synthetic actions · Runs saved in this browser';
    el('risk').oninput = () => {
      el('score').textContent = el('risk').value;
      render();
    };
  } else {
    [catalog, evaluation] = await Promise.all([json('/api'),json('evaluation.json')]);
  }
  for (const [key, spec] of Object.entries(catalog.cases)) {
    const button = node('button', spec.name);
    button.dataset.key = key;
    button.onclick = () => reset(key);
    el('cases').append(button);
    el('switcher').add(new Option(spec.name, key));
  }
  await historyList();
  reset(scenario);
}
init().catch(error => el('error').textContent = error.message);
