export const catalog = [
  {name:'After Hours', genre:'Lo-fi house', bpm:108, cover:'purple', root:45, pattern:0},
  {name:'Glass Coast', genre:'Synthwave', bpm:96, cover:'green', root:43, pattern:1},
  {name:'Static Bloom', genre:'Breakbeat', bpm:126, cover:'amber', root:47, pattern:2},
];

const tau=2*Math.PI;
const hz = note => 440*2**((note-69)/12);
export function makeDemo(ctx,track){
  const rate=22050;
  const beat=60/track.bpm, bars=16;
  const length=Math.ceil(bars*4*beat*rate);
  const buffers=Array.from({length:4},()=>ctx.createBuffer(2,length,rate));
  const waves=buffers.map(buffer=>[buffer.getChannelData(0),buffer.getChannelData(1)]);
  let seed=6317+track.pattern;
  const noise=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2147483648-1;};
  function note(part, at, duration, pan, voice){
    const offset=Math.round(at*rate), size=Math.min(Math.round(duration*rate),length-offset);
    const [l,r]=waves[part];
    for(let i=0;i<size;i++){
      const s=voice(i/rate,i/size);
      l[offset+i]+=s*(1-pan*.48);
      r[offset+i]+=s*(1+pan*.48);
    }
  }
  const progression=[[0,3,7,10],[5,8,12,15],[3,7,10,14],[7,10,14,17]];
  const top=[0,2,1,3,2,1,2,0];
  for(let bar=0;bar<bars;bar++){
    const at=bar*4*beat, chord=progression[bar%4];
    const kick=track.pattern===2?[0,1.5,2.75,3.5]:track.pattern===1?[0,2.5]:[0,1,2,3];
    for(const step of kick){
      note(0,at+step*beat,.25,0,(t,q)=>.37*Math.sin(tau*(49*t+2.2*(1-Math.exp(-33*t))))*Math.exp(-t*17)*Math.min(t*450,1)*(1-q));
    }
    if(bar>=1) for(const step of [1,3]){
      let last=0;
      note(0,at+step*beat,.19,.08,(t,q)=>{
        const n=noise(), high=n-last*.65;last=n;
        return (.145*high+.09*Math.sin(tau*173*t))*Math.exp(-t*23)*Math.min(t*220,1)*(1-q);
      });
    }
    for(let eighth=0;eighth<8;eighth++){
      if(track.pattern===1 && eighth%2===0) continue;
      const open=eighth%2===1;
      let last=0;
      note(0,at+eighth*beat/2+(open?.015:0),open?.13:.045,eighth%2===0?-.55:.45,(t,q)=>{
        const n=noise(), high=n-last;last=n;
        return high*(open?.045:.032)*Math.exp(-t*(open?43:75))*Math.min(t*600,1)*(1-q);
      });
    }
    if(bar>0) for(const [i,step] of [0,.75,1.5,2.5,3.25].entries()){
      if(track.pattern===1 && i%2) continue;
      const f=hz(track.root-12+chord[i===3?2:0]+(i===4&&bar%2?12:0));
      note(1,at+step*beat,beat*(i===0?.63:.40),0,(t,q)=>{
        const p=t*tau*f;
        return (.24*Math.sin(p)+.05*Math.sin(2*p)+.026*Math.sin(3*p))*Math.min(t*90,1)*(1-q)**1.4;
      });
    }
    for(const [i,pitch] of chord.entries()){
      const f=hz(track.root+12+pitch);
      const pan=(i-1.5)*.39;
      if(track.pattern===1){
        note(3,at,beat*3.9,pan,(t,q)=>.055*(Math.sin(tau*f*t)+.35*Math.sin(tau*(f+.9)*t))*Math.min(1,t*6,(1-q)*5));
      }else for(const hit of [0,1.75,2.75]){
        note(3,at+(hit+i*.019)*beat,beat*.86,pan,(t,q)=>.078*(Math.sin(tau*f*t)+.31*Math.sin(tau*f*2*t)*Math.exp(-t*10))*Math.min(t*160,1)*Math.exp(-t*4)*(1-q));
      }
    }
    if(bar>=2) for(const [i,step] of [0,.5,1.5,2,2.75,3.5].entries()){
      if((i+bar+track.pattern)%5===1) continue;
      const f=hz(track.root+24+chord[top[(bar+i)%top.length]]);
      for(const [delay,amp,pan] of [[0,.12,-.16],[beat*.75,.039,.76],[beat*1.5,.022,-.72]]){
        note(2,at+step*beat+delay,beat*.69,pan,(t,q)=>{
          const p=t*tau*f;
          return amp*Math.sin(p+.43*Math.sin(p*2))*Math.min(t*85,1)*Math.exp(-t*5)*(1-q);
        });
      }
    }
  }
  const mix=ctx.createBuffer(2,length,rate);
  for(let c=0;c<2;c++){
    const out=mix.getChannelData(c);
    for(let i=0;i<length;i++){
      const fade=Math.min(1,(length-i)/(rate*.28));
      for(const [l,r] of waves){
        const d=c===0?l:r;
        d[i]*=fade;
        out[i]+=d[i];
      }
    }
  }
  return {mix,stems:['Drums','Bass','Keys','Chords'].map((label,i)=>[label,buffers[i]])};
}
export function peaks(buffer,count){
  const data=Array.from({length:buffer.numberOfChannels},(_,c)=>buffer.getChannelData(c));
  const result=new Float32Array(count);
  let max=.01;
  for(let bin=0;bin<count;bin++){
    const a=Math.floor(bin*buffer.length/count);
    const z=Math.min(buffer.length,Math.max(a+1,Math.floor((bin+1)*buffer.length/count)));
    const step=Math.max(1,Math.floor((z-a)/85));
    let peak=0;
    for(let i=a;i<z;i+=step) for(const channel of data) peak=Math.max(peak,Math.abs(channel[i]));
    result[bin]=peak;
    max=Math.max(max,peak);
  }
  return result.map(value=>Math.min(1,(value/max)**.72));
}
export function encodeWav(buffer){
  const channels=buffer.numberOfChannels, size=buffer.length*channels*2;
  const view=new DataView(new ArrayBuffer(44+size));
  const tag=(start,s)=>[...s].forEach((ch,i)=>view.setUint8(start+i,ch.charCodeAt(0)));
  tag(0,'RIFF');view.setUint32(4,36+size,true);tag(8,'WAVE');
  tag(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);
  view.setUint16(22,channels,true);view.setUint32(24,buffer.sampleRate,true);
  view.setUint32(28,buffer.sampleRate*channels*2,true);
  view.setUint16(32,channels*2,true);view.setUint16(34,16,true);
  tag(36,'data');view.setUint32(40,size,true);
  const data=Array.from({length:channels},(_,c)=>buffer.getChannelData(c));
  for(let i=0;i<buffer.length;i++) for(let c=0;c<channels;c++){
    const v=Math.min(1,Math.max(-1,data[c][i]));
    view.setInt16(44+2*(i*channels+c),v<0?v*32768:v*32767,true);
  }
  return new Blob([view.buffer],{type:'audio/wav'});
}

export function splitLayers(ctx,input){
  const layers=['Bass','Center','Sides','Highs'].map(label=>[label,ctx.createBuffer(2,input.length,input.sampleRate)]);
  const out=layers.map(([,buffer])=>[buffer.getChannelData(0),buffer.getChannelData(1)]);
  const left=input.getChannelData(0);
  const right=input.getChannelData(Math.min(1,input.numberOfChannels-1));
  const lowAlpha=1-Math.exp(-tau*145/input.sampleRate);
  const highAlpha=1-Math.exp(-tau*3100/input.sampleRate);
  const low=[0,0], broad=[0,0];
  for(let i=0;i<input.length;i++){
    const l=left[i], r=right[i];
    low[0]+=lowAlpha*(l-low[0]); low[1]+=lowAlpha*(r-low[1]);
    broad[0]+=highAlpha*(l-broad[0]); broad[1]+=highAlpha*(r-broad[1]);
    const midL=broad[0]-low[0], midR=broad[1]-low[1];
    const center=(midL+midR)/2, side=(midL-midR)/2;
    out[0][0][i]=low[0]; out[0][1][i]=low[1];
    out[1][0][i]=center; out[1][1][i]=center;
    out[2][0][i]=side; out[2][1][i]=-side;
    out[3][0][i]=l-broad[0]; out[3][1][i]=r-broad[1];
  }
  return layers;
}
