// Isolated from the workflow worker. Only synthetic case data crosses this boundary.
let generate;
async function loadModel() {
  const {env, pipeline} = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6/dist/transformers.min.js');
  env.allowLocalModels = false;
  env.backends.onnx.wasm.numThreads = 1;
  return pipeline('text-generation', 'HuggingFaceTB/SmolLM2-135M-Instruct', {
    revision: '12fd25f77366fa6b3b4b768ec3050bf629380bac',
    device: 'wasm', dtype: 'q4',
    progress_callback: info => {
      if (info.status === 'progress' && info.file.endsWith('.onnx')) {
        self.postMessage({progress: Math.round(info.loaded / 1000000)});
      }
    }
  });
}

self.onmessage = async ({data}) => {
  try {
    generate ??= await loadModel();
    self.postMessage({running:true});
    const prompt = [
      'Classify a workflow request. If the risk score is above 30, answer REVIEW. Otherwise answer PROCEED.',
      'Risk 10: PROCEED', 'Risk 85: REVIEW', 'Risk 23: PROCEED', 'Risk 57: REVIEW',
      'Request: ' + data.subject, 'Risk ' + data.risk + ':'
    ].join('\n');
    const output = await generate(prompt, {do_sample:false,max_new_tokens:8,return_full_text:false});
    const text = output[0].generated_text.trim().split('\n')[0].trim();
    self.postMessage({text});
  } catch (error) {
    self.postMessage({error:error.message});
  }
};
