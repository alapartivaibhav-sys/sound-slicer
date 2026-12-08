export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const minLength = .03;
let nextId = 0;

export function makeClips(stems, template){
  return stems.flatMap(part => {
    const source = template ?? [{at:0, offset:0, length:part.buffer.duration, stretch:1, gain:1, fadeIn:0, fadeOut:0}];
    return source.map(clip => ({...clip, length:Math.min(clip.length,part.buffer.duration-clip.offset), part, id:++nextId}))
      .filter(clip => clip.length > 0);
  });
}

export const clipDuration = clip => clip.length*clip.stretch;
export const clipEnd = clip => clip.at+clipDuration(clip);
const format = t => Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');

export function scheduleClips(context, output, clips, from, to, when, speed, level, featured){
  const lead = clips.find(clip=>clip.id===featured && clip.gain>0 && level(clip.part)>0);
  const scheduled = [];
  for(const clip of clips){
    const a = Math.max(clip.at,from), b = Math.min(clipEnd(clip),to);
    if(b-a<.00001) continue;
    const source = context.createBufferSource();
    const volume = context.createGain(), fades = context.createGain(), duck = context.createGain();
    const whenAt = t => when+(t-from)/speed;
    const duration = clipDuration(clip);
    const fadeIn = Math.min(clip.fadeIn,duration/2);
    const fadeOut = Math.min(clip.fadeOut,duration/2);
    const edge = clipEnd(clip);
    source.buffer = clip.part.buffer;
    source.playbackRate.value = speed/clip.stretch;
    volume.gain.value = level(clip.part)*clip.gain;
    fades.gain.setValueAtTime(Math.min(fadeIn ? (a-clip.at)/fadeIn : 1,fadeOut ? (edge-a)/fadeOut : 1,1),whenAt(a));
    if(fadeIn && a<clip.at+fadeIn){
      const fadeEnd = Math.min(b,clip.at+fadeIn);
      fades.gain.linearRampToValueAtTime((fadeEnd-clip.at)/fadeIn,whenAt(fadeEnd));
    }
    if(fadeOut && b>edge-fadeOut){
      if(a<edge-fadeOut) fades.gain.setValueAtTime(1,whenAt(edge-fadeOut));
      fades.gain.linearRampToValueAtTime((edge-b)/fadeOut,whenAt(b));
    }
    if(lead && lead!==clip && lead.at<b && clipEnd(lead)>a){
      const finish = clipEnd(lead);
      const ramp = Math.min(.045,clipDuration(lead)/2);
      const points = [lead.at,lead.at+ramp,finish-ramp,finish];
      const duckAt = t => 1-.60*clamp(Math.min(t-lead.at,finish-t)/ramp,0,1);
      duck.gain.setValueAtTime(duckAt(a),whenAt(a));
      for(const point of [...points,b]){
        if(point>a && point<=b) duck.gain.linearRampToValueAtTime(duckAt(point),whenAt(point));
      }
    }
    source.connect(volume).connect(fades).connect(duck).connect(output);
    source.start(whenAt(a),clip.offset+(a-clip.at)/clip.stretch);
    source.stop(whenAt(b));
    scheduled.push({source,volume,fades,duck,clip,until:whenAt(b)});
  }
  return scheduled;
}

export function arrangementEditor({read, change, seek, drawWave}){
  const $ = id => document.getElementById(id);
  const timeline = $('clipTimeline'), lanes = $('clipLanes');
  const fields = ['clipAt','clipOffset','clipLength','clipStretch','clipGain','clipFadeIn','clipFadeOut'];
  let selected, drag, span = 1;

  function selection(){
    return read().clips.find(clip => clip.id===selected);
  }
  function showSelection(){
    const clip = selection();
    const {featured, position} = read();
    $('clipInspector').hidden=!clip;
    for(const el of lanes.querySelectorAll('.clip')){
      const id = Number(el.dataset.id);
      el.classList.toggle('selected',id===selected);
      el.classList.toggle('featured',id===featured);
      el.setAttribute('aria-pressed',String(id===selected));
    }
    $('resetArrangement').disabled=!read().dirty;
    $('splitClip').disabled=!clip || (position-clip.at)/clip.stretch<minLength || (clipEnd(clip)-position)/clip.stretch<minLength;
    if(!clip) return;
    $('clipTitle').textContent=clip.part.label+' clip';
    $('featureClip').setAttribute('aria-pressed',String(featured===clip.id));
    $('featureClip').textContent=featured===clip.id ? 'In front' : 'Bring forward';
    const values = [clip.at,clip.offset,clip.length,clip.stretch,clip.gain*100,clip.fadeIn,clip.fadeOut];
    for(const [i,id] of fields.entries()) $(id).value=+values[i].toFixed(3);
    $('clipOffset').max=Math.max(0,clip.part.buffer.duration-minLength);
    $('clipLength').max=clip.part.buffer.duration-clip.offset;
    $('clipFadeIn').max=$('clipFadeOut').max=clipDuration(clip)/2;
  }

  function layout(el,clip){
    el.style.left=(clip.at/span*100)+'%';
    el.style.width=(clipDuration(clip)/span*100)+'%';
  }

  function beginDrag(event, clip, el){
    if(event.button!==0) return;
    event.stopPropagation();
    event.preventDefault();
    selected=clip.id;
    showSelection();
    el.focus({preventScroll:true});
    const edge=event.target.closest('[data-edge]')?.dataset.edge;
    const type=edge==='left'?'left':edge==='right'?($('stretchMode').getAttribute('aria-pressed')==='true' || event.altKey ? 'stretch' : 'right'):'move';
    const width=el.parentElement.getBoundingClientRect().width;
    drag={id:event.pointerId,clip,el,type,x:event.clientX,unit:span/width,preview:clip,moved:false};
    el.setPointerCapture(event.pointerId);
  }

  function moveDrag(event){
    if(!drag || drag.id!==event.pointerId) return;
    const {clip,el,type,x,unit} = drag;
    if(Math.abs(event.clientX-x)<3 && !drag.moved) return;
    drag.moved=true;
    const shift=(event.clientX-x)*unit;
    let edit;
    if(type==='move') edit={at:Math.max(0,clip.at+shift)};
    if(type==='right') edit={length:clamp(clip.length+shift/clip.stretch,minLength,clip.part.buffer.duration-clip.offset)};
    if(type==='left'){
      const delta=clamp(shift/clip.stretch,-Math.min(clip.offset,clip.at/clip.stretch),clip.length-minLength);
      edit={at:Math.max(0,clip.at+delta*clip.stretch),offset:Math.max(0,clip.offset+delta),length:clip.length-delta};
    }
    if(type==='stretch') edit={stretch:clamp((clipDuration(clip)+shift)/clip.length,.25,4)};
    drag.preview={...clip,...edit};
    layout(el,drag.preview);
  }

  function finishDrag(event){
    if(!drag || drag.id!==event.pointerId) return;
    const {el,clip,preview,moved}=drag;
    drag=null;
    if(event.type==='pointercancel' || !moved){layout(el,clip);return;}
    change({replace:preview});
    lanes.querySelector('[data-id="'+selected+'"]')?.focus({preventScroll:true});
  }

  function render(reset=false){
    const {stems,clips,duration}=read();
    if(reset || !selection()) selected=clips[0]?.id;
    span=duration+Math.max(1,duration*.16);
    lanes.replaceChildren();
    $('clipTicks').replaceChildren();
    for(let i=0;i<=6;i++){
      const tick=document.createElement('span');
      tick.textContent=span<9 ? (i*span/6).toFixed(1)+'s' : format(i*span/6);
      $('clipTicks').append(tick);
    }
    for(const part of stems){
      const lane=document.createElement('div');
      lane.className='clip-lane';
      lane.style.setProperty('--stem',part.color);
      const label=document.createElement('div');
      label.className='lane-label';
      label.textContent=part.label;
      const track=document.createElement('div');
      track.className='lane-track';
      track.onpointerdown=event=>{
        if(event.target!==track || event.button!==0) return;
        const box=track.getBoundingClientRect();
        seek((event.clientX-box.left)/box.width*span);
      };
      for(const clip of clips.filter(c=>c.part===part)){
        const el=document.createElement('button');
        el.type='button';
        el.className='clip';
        el.dataset.id=clip.id;
        el.setAttribute('aria-label',part.label+' clip at '+clip.at.toFixed(2)+' seconds');
        el.innerHTML='<span class="clip-wave" aria-hidden="true"><canvas></canvas></span><span class="clip-name"></span><span class="clip-edge left" data-edge="left" aria-hidden="true"></span><span class="clip-edge right" data-edge="right" aria-hidden="true"></span>';
        el.querySelector('.clip-name').textContent=part.label;
        track.append(el);
        layout(el,clip);
        el.onclick=()=>{selected=clip.id;showSelection();};
        el.onpointerdown=event=>beginDrag(event,clip,el);
        el.onpointermove=moveDrag;
        el.onpointerup=el.onpointercancel=finishDrag;
        el.onkeydown=event=>{
          if(event.key!=='ArrowLeft' && event.key!=='ArrowRight') return;
          event.preventDefault();
          selected=clip.id;
          const shift=(event.key==='ArrowLeft'?-1:1)*(event.shiftKey?1:.1);
          change({replace:{...clip,at:Math.max(0,clip.at+shift)}});
          lanes.querySelector('[data-id="'+selected+'"]')?.focus({preventScroll:true});
        };
      }
      lane.append(label,track);
      lanes.append(lane);
    }
    showSelection();
    draw();
  }

  function draw(){
    for(const el of lanes.querySelectorAll('.clip')){
      const clip=read().clips.find(item=>item.id===Number(el.dataset.id));
      if(!clip) continue;
      const count=clip.part.peaks.length;
      const a=Math.floor(count*clip.offset/clip.part.buffer.duration);
      const b=Math.max(a+1,Math.ceil(count*(clip.offset+clip.length)/clip.part.buffer.duration));
      const canvas=el.querySelector('canvas');
      canvas.style.width='100%';
      drawWave(canvas,clip.part.peaks.subarray(a,b),clip.part.color);
    }
  }

  function playhead(value){
    $('clipMarker').style.left=clamp(value/span,0,1)*100+'%';
    const clip=selection();
    $('splitClip').disabled=!clip || (value-clip.at)/clip.stretch<minLength || (clipEnd(clip)-value)/clip.stretch<minLength;
  }

  $('clipTicks').onpointerdown=event=>{
    const box=event.currentTarget.getBoundingClientRect();
    seek((event.clientX-box.left)/box.width*span);
  };
  $('stretchMode').onclick=event=>{
    const el=event.currentTarget;
    el.setAttribute('aria-pressed',String(el.getAttribute('aria-pressed')!=='true'));
  };
  $('featureClip').onclick=()=>{const clip=selection();if(clip) change({featured:read().featured===clip.id?null:clip.id});};
  $('resetArrangement').onclick=()=>{change({reset:true});};
  $('duplicateClip').onclick=()=>{
    const clip=selection();
    if(!clip) return;
    const copy={...clip,id:++nextId,at:clipEnd(clip)};
    selected=copy.id;
    change({add:copy});
  };
  $('deleteClip').onclick=()=>{const clip=selection();if(clip) change({remove:clip.id});};
  $('splitClip').onclick=()=>{
    const clip=selection();
    if(!clip) return;
    const at=read().position;
    const split=(at-clip.at)/clip.stretch;
    if(split<minLength || clip.length-split<minLength) return;
    const tail={...clip,id:++nextId,at,offset:clip.offset+split,length:clip.length-split,fadeIn:0};
    change({replace:{...clip,length:split,fadeOut:0},add:tail});
  };
  for(const [i,id] of fields.entries()) $(id).onchange=()=>{
    const clip=selection();
    const value=$(id).valueAsNumber;
    if(!clip || !Number.isFinite(value)){showSelection();return;}
    const key=['at','offset','length','stretch','gain','fadeIn','fadeOut'][i];
    const edited={...clip};
    const limits=[[0,7200],[0,clip.part.buffer.duration-minLength],[minLength,clip.part.buffer.duration-clip.offset],[.25,4],[0,2],[0,clipDuration(clip)/2],[0,clipDuration(clip)/2]];
    edited[key]=clamp(i===4?value/100:value,...limits[i]);
    edited.length=Math.min(edited.length,clip.part.buffer.duration-edited.offset);
    change({replace:edited});
  };
  new ResizeObserver(draw).observe(timeline);
  return {render,playhead};
}
