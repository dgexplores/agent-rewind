import {Annotation, StateGraph, START, END, MemorySaver} from '@langchain/langgraph';
const schema=Annotation.Root({name:Annotation(),approved:Annotation()});
export async function requestApproval(name, decide) {
  const flow=new StateGraph(schema)
    .addNode('review',s=>({approved:s.approved===true}))
    .addEdge(START,'review').addEdge('review',END)
    .compile({checkpointer:new MemorySaver(),interruptBefore:['review']});
  const config={configurable:{thread_id:crypto.randomUUID()}};
  const paused=await flow.invoke({name},config);
  const answer=await decide(paused.name);
  await flow.updateState(config,{approved:answer},START);
  const result=await flow.invoke(null,config);
  return result.approved===true;
}
