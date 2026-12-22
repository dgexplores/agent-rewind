const el = id => document.getElementById(id);
const recorded = location.hostname.endsWith('.github.io') || location.search === '?recorded';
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
  requestId = crypto.randomUUID();
  run = comparison = null;
  el('history').value = '';
  el('error').textContent = '';
  render();
}

function render() {
  const spec = run?.spec || catalog.cases[scenario];
  el('switcher').value = scenario;
  const first = run?.effects[0];
  const count = run?.outputs.length || 0;
  const phase = run?.phase || 'idle';
  const review = spec.input.risk > 60;
  const paused = phase === 'ready';
  const done = phase === 'complete';
  const settled = done || phase === 'review';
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
    'Every step is checkpointed. Compare a stricter decision on the saved input without calling any tools.' :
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
    'Evaluate request' : recorded ? 'Show worker crash' : 'Run & crash worker';
  el('secondary').textContent = run ? 'New run' : 'Run normally';
  el('secondary').hidden = !run && review;
  el('comparison').hidden = !comparison;
  if (comparison) {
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
  el('raw').textContent = JSON.stringify(run || spec, null, 2);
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
  document.querySelectorAll('button,select').forEach(b => b.disabled = true);
  try {
    await action();
    render();
  } catch (error) {
    el('primary').textContent = previousLabel;
    el('error').textContent = error.message;
  } finally {
    busy = false;
    el('primary').removeAttribute('aria-busy');
    document.querySelectorAll('button,select').forEach(b => b.disabled = false);
    if (focus && document.activeElement === document.body) focus.focus({
      preventScroll: true
    });
  }
}
async function historyList() {
  if (recorded) return;
  const {
    history
  } = await json('/api');
  el('history').replaceChildren(new Option('Recent runs', ''));
  for (const item of history) {
    el('history').add(new Option(item.name + ' · ' + item.id.slice(0, 6), item.id));
  }
  el('history').value = run?.id || '';
}
async function start(crash) {
  run = recorded ? catalog.traces[scenario][crash ? 'paused' : 'normal'] :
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
    run = recorded ? catalog.traces[scenario].recovered : await json('/api/resume', {
      id: run.id
    });
    return historyList();
  }
  comparison = recorded ? catalog.traces[scenario].comparison :
    await json('/api/compare', {
      id: run.id,
      model: Boolean(catalog.model)
    });
});
el('secondary').onclick = () => perform(() => run ? reset(scenario) : start(false));
el('history').onchange = () => perform(async () => {
  if (!el('history').value) return reset(scenario);
  run = await json('/api/run/' + el('history').value);
  comparison = null;
  scenario = Object.keys(catalog.cases).find(key => catalog.cases[key].name === run.spec.name);
});
el('switcher').onchange = event => reset(event.target.value);
async function init() {
  [catalog, evaluation] = await Promise.all([json(recorded ? 'traces.json' : '/api'), json(
    'evaluation.json')]);
  if (recorded) {
    el('mode').textContent = 'Recorded demo';
    el('context').textContent =
    'Recorded worker runs · Synthetic data · Run locally for live execution';
    el('history').hidden = true;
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
