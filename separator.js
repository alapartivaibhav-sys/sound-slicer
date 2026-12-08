const runtime = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/';
const model = 'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx';
const samples = 343980;
const overlap = Math.floor(samples/4);
const stride = samples-overlap;

self.onmessage=async ({data:audio})=>{
  let session;
  let stage = "loading the model";
  try{
    self.postMessage({message:'Loading the separation engine and model (about 166 MB on first use)…'});
    const ort=await import(runtime+'ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths=runtime;
    ort.env.wasm.numThreads=1;
    const response=await fetch(model);
    if(!response.ok) throw Error('The model download returned HTTP '+response.status+'.');
    const modelBytes=new Uint8Array(await response.arrayBuffer());
    if(modelBytes.length<160000000) throw Error('The model download was incomplete.');
    self.postMessage({message:'Starting the separation engine…'});
    stage = 'starting the engine';
    session=await ort.InferenceSession.create(modelBytes,{executionProviders:['wasm'],enableCpuMemArena:false,enableMemPattern:false,graphOptimizationLevel:'disabled',extra:{session:{disable_prepacking:'1'}}});
    stage = 'processing audio';
    const length=audio[0].length;
    const outputs=Array.from({length:4},()=>[new Float32Array(length),new Float32Array(length)]);
    const chunks=Math.max(1,Math.ceil((length-samples)/stride)+1);
    const chunk=new Float32Array(2*samples);
    for(let part=0;part<chunks;part++){
      self.postMessage({message:'Separating audio · section '+(part+1)+' of '+chunks,progress:part/chunks});
      const start=part*stride;
      const count=Math.min(samples,length-start);
      chunk.fill(0);
      for(let c=0;c<2;c++) chunk.set(audio[c].subarray(start,start+count),c*samples);
      const input=new ort.Tensor('float32',chunk,[1,2,samples]);
      let result;
      try {
        result=await session.run({[session.inputNames[0]]:input});
        const data=result[session.outputNames[0]].data;
        if(data.length!==8*samples) throw Error('The loaded model returned an unexpected response.');
        for(let i=0;i<count;i++){
          let weight=1;
          if(part>0 && i<overlap) weight=i/overlap;
          if(part<chunks-1 && i>=stride) weight=(samples-i)/overlap;
          for(let stem=0;stem<4;stem++){
            for(let channel=0;channel<2;channel++){
              const offset=(2*stem+channel)*samples;
              outputs[stem][channel][start+i]+=data[offset+i]*weight;
            }
          }
        }
      }finally{
        input.dispose();
        if(result) for(const tensor of Object.values(result)) tensor.dispose();
      }
    }
    self.postMessage({outputs},outputs.flat().map(channel=>channel.buffer));
  }catch(error){
    const detail=error.message || '';
    self.postMessage({error:/Aborted|bad_alloc|out of memory/i.test(detail) ? 'The browser could not finish '+stage+'. Try desktop Chrome or use Quick split.' : detail || 'The model could not be loaded on this device.'});
  }finally{
    if(session) await session.release();
  }
};
