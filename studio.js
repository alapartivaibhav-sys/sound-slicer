import {catalog, makeDemo, encodeWav, peaks, splitLayers} from './audio.js';
import {arrangementEditor, clipEnd, makeClips, scheduleClips} from './arrangement.js';

const $ = id => document.getElementById(id);
const ctx = new (window.AudioContext || window.webkitAudioContext)();
const master = ctx.createGain();
master.gain.value = .8;
master.connect(ctx.destination);
const colors = ['#f1a5cb','#f6ba82','#8bdac9','#ac9af8'];
const icons = ['♫','✦','≈','♬'];
let title, mix, stems, mode, sourceKind, activeDemo, playNodes = [], clockStart = 0;
let position = 0, start = 0, end = 0, rate = 1, playing = false, loop = false, original = false;
let trimOpen = false, playbackRequest = 0, worker, importRunning = false, exporting = false;
let wavePeaks = [], sourcePeaks = [], clips = [], featured = null, dirty = false;
let arrangementLength = 0, trimActive = false, nextLoop = Infinity, loopTimer;
const editor = arrangementEditor({
  read:()=>({clips,stems,featured,position:current(),duration:arrangementLength,dirty}),
  change:editArrangement,
  seek:reposition,
  drawWave:canvasWave,
});

const fmt = t => Math.floor(t/60) + ':' + String(Math.floor(t%60)).padStart(2,'0');
const buttonState = (el, on) => el.setAttribute('aria-pressed', String(on));
const notice = s => { $('status').textContent = s; };

function renderLibrary(){
  const search = $('search').value.trim().toLowerCase();
  $('library').replaceChildren();
  for(const track of catalog.filter(t => (t.name+' '+t.genre).toLowerCase().includes(search))){
    const button = document.createElement('button');
    button.className = 'library-track'+(track === activeDemo ? ' active':'');
    const cover = document.createElement('span');
    cover.className = 'cover '+track.cover;
    const label = document.createElement('span');
    const name = document.createElement('strong');
    const genre = document.createElement('small');
    name.textContent = track.name;
    genre.textContent = track.genre+' · '+track.bpm+' BPM';
    label.append(name,genre);
    button.append(cover,label);
    button.onclick = () => { if(track !== activeDemo) loadDemo(track); };
    $('library').append(button);
  }
  if (!$('library').children.length) $('library').textContent = 'No tracks found.';
}
function trackInfo(name, buffer, parts, kind, details, cover){
  cancelSeparation();
  stop();
  title = name;
  mix = buffer;
  stems = parts.map(([label, buffer],i) => ({label, buffer, color:colors[i%4], volume:1, solo:false, mute:false, peaks:peaks(buffer,440)}));
  mode = kind;
  sourceKind = kind;
  start = position = 0;
  dirty = trimActive = false;
  featured = null;
  clips = makeClips(stems);
  loop = original = trimOpen = false;
  $('title').textContent = title;
  $('album').className = 'cover '+cover;
  $('subtitle').textContent = details;
  $('original').hidden = kind === 'file';
  $('trimControls').hidden = true;
  for(const id of ['trim','original','loop','stretchMode']) buttonState($(id),false);
  $('splitControls').hidden = kind !== 'file';
  $('quickSplit').hidden=false;
  sourcePeaks = peaks(mix,950);
  refreshArrangement(true);
  renderStems();
  renderLibrary();
  notice('');
  updatePosition();
}
function refreshArrangement(reset=false){
  arrangementLength = Math.max(mix.duration,...clips.map(clipEnd));
  if(!trimActive || end>arrangementLength) end=arrangementLength;
  if(start>=end-.03) start=Math.max(0,end-.03);
  position=Math.min(position,end);
  $('seek').max=arrangementLength;
  $('duration').textContent=fmt(arrangementLength);
  $('ticks').replaceChildren(...Array.from({length:7},(_,i)=>{
    const tick=document.createElement('span');
    tick.textContent=fmt(arrangementLength*i/6);
    return tick;
  }));
  wavePeaks=sourcePeaks.map((_,i)=>{
    const time=i/(sourcePeaks.length-1)*arrangementLength;
    if(original || !dirty){
      return time>=mix.duration?0:sourcePeaks[Math.floor(time/mix.duration*sourcePeaks.length)];
    }
    return Math.min(1,clips.reduce((sum,clip)=>{
      if(time<clip.at || time>=clipEnd(clip)) return sum;
      const offset=clip.offset+(time-clip.at)/clip.stretch;
      const p=clip.part.peaks;
      return sum+(p[Math.min(p.length-1,Math.floor(offset/clip.part.buffer.duration*p.length))]||0)*clip.gain*.65;
    },0));
  });
  syncTrim();
  editor.render(reset);
  updatePosition();
}
function editArrangement(edit){
  const resume=playing;
  stop();
  if(edit.reset){
    clips=makeClips(stems);
    featured=null;
    dirty=false;
  }else{
    if(edit.replace) clips=clips.map(clip=>clip.id===edit.replace.id?edit.replace:clip);
    if(edit.add) clips=[...clips,edit.add];
    if(edit.remove){
      clips=clips.filter(clip=>clip.id!==edit.remove);
      if(featured===edit.remove) featured=null;
    }
    if(edit.featured!==undefined) featured=edit.featured;
    dirty=true;
  }
  if(original){
    original=false;
    buttonState($('original'),false);
  }
  refreshArrangement(edit.reset);
  if(resume) play();
}
function replaceStems(parts,nextMode){
  const template=mode==='file'?clips:undefined;
  stems=parts;
  clips=makeClips(stems,template);
  featured=null;
  if(!template) dirty=false;
  mode=nextMode;
  refreshArrangement(true);
  renderStems();
}
function loadDemo(track){
  const demo = makeDemo(ctx,track);
  activeDemo = track;
  trackInfo(track.name,demo.mix,demo.stems,'demo',track.genre+' · '+track.bpm+' BPM · Original demo',track.cover);
}
async function decode(bytes,name){
  const audio = await ctx.decodeAudioData(bytes);
  if(audio.duration < .05) throw Error('This clip is too short.');
  activeDemo = null;
  trackInfo(name,audio,[['Full mix',audio]],'file',fmt(audio.duration)+' · Imported audio','blue');
}
function canvasWave(canvas, values, tint, central){
  const w = Math.round(canvas.clientWidth), h = Math.round(canvas.clientHeight);
  if(!w || !h) return;
  const scale = Math.min(devicePixelRatio || 1,2);
  if(canvas.width !== w*scale || canvas.height !== h*scale){canvas.width=w*scale;canvas.height=h*scale;}
  const c=canvas.getContext('2d');
  c.setTransform(scale,0,0,scale,0,0);
  c.clearRect(0,0,w,h);
  c.fillStyle = tint;
  const isTimeline = typeof central === 'number';
  const count = Math.min(values.length,Math.max(1,Math.floor(w/(isTimeline ? 4 : 3))));
  const width = w/count;
  for(let i=0;i<count;i++){
    const amp = values[Math.floor(i*values.length/count)];
    const height = Math.max(2, amp*(h-8));
    if (isTimeline) c.fillStyle = i/count <= central ? '#d1b7ff' : '#745d97';
    c.fillRect(i*width+.5,(h-height)/2,Math.max(1,width-1.5),height);
  }
}
function updatePosition(displayPosition=position){
  if(!mix) return;
  $('elapsed').textContent = fmt(displayPosition);
  $('playhead').style.left = (displayPosition/arrangementLength*100)+'%';
  $('seek').value = displayPosition;
  const region = $('region');
  region.hidden = start === 0 && end === arrangementLength;
  region.style.left = (start/arrangementLength*100)+'%';
  region.style.right = (100-end/arrangementLength*100)+'%';
  canvasWave($('wave'),wavePeaks,'#b495fc',displayPosition/arrangementLength);
  editor.playhead(displayPosition);
}
function effective(part, list){
  return part.mute || (list.some(s=>s.solo) && !part.solo) ? 0 : part.volume;
}
function renderStems(){
  $('stemHint').textContent = mode === 'file' ? 'Separate vocals, drums, bass, and other instruments with AI, or use a quick frequency split.' : 'Solo a part or blend it back into the mix.';
  $('stems').replaceChildren();
  for(const [i,part] of stems.entries()){
    const row = document.createElement('div');
    row.className='stem';
    row.style.setProperty('--stem',part.color);
    row.innerHTML='<div class="stem-label"><span class="stem-icon" aria-hidden="true"></span><span></span></div><canvas class="stem-wave" aria-hidden="true"></canvas><div class="stem-buttons"><button type="button">S</button><button type="button">M</button></div><label class="stem-volume"><input type="range" min="0" max="1.5" step=".01"><output></output></label>';
    row.querySelector('.stem-icon').textContent = icons[i%4];
    row.querySelector('.stem-label span:last-child').textContent = part.label;
    const [solo,mute] = row.querySelectorAll('button');
    solo.setAttribute('aria-label','Solo '+part.label);
    mute.setAttribute('aria-label','Mute '+part.label);
    solo.title='Solo '+part.label;
    mute.title='Mute '+part.label;
    const slider = row.querySelector('input');
    slider.setAttribute('aria-label',part.label+' volume');
    const out = row.querySelector('output');
    const paint = () => {
      buttonState(solo,part.solo);
      buttonState(mute,part.mute);
      row.classList.toggle('dim',effective(part,stems)===0);
      slider.value = part.volume;
      out.value = Math.round(part.volume*100)+'%';
    };
    part.paint = paint;
    solo.onclick = () => { part.solo=!part.solo; updateGains(true); };
    mute.onclick = () => { part.mute=!part.mute; updateGains(true); };
    slider.oninput = () => { part.volume=+slider.value; updateGains(); };
    $('stems').append(row);
    paint();
  }
  drawStems();
}
function drawStems(){
  $('stems').querySelectorAll('canvas').forEach((canvas,i) => canvasWave(canvas,stems[i].peaks,stems[i].color,false));
}
function updateGains(recheckDuck=false){
  stems.forEach(part => part.paint());
  if(recheckDuck && featured!==null && playing && !original){stop();play();return;}
  for(const {volume,clip} of playNodes){
    if(clip.part.label) volume.gain.setTargetAtTime(effective(clip.part,stems)*clip.gain,ctx.currentTime,.012);
  }
}
function current(){
  if(!playing) return position;
  const next = position+Math.max(0,ctx.currentTime-clockStart)*rate;
  if(loop && next >= end) return start+(next-end)%(end-start);
  return Math.min(next,end);
}
function disconnect({source,volume,fades,duck}){
  source.disconnect();
  volume.disconnect();
  fades.disconnect();
  duck.disconnect();
}
function stop(){
  playbackRequest++;
  position = current();
  playing = false;
  clearInterval(loopTimer);
  for(const entry of playNodes){
    entry.source.stop();
    disconnect(entry);
  }
  playNodes=[];
  $('play').textContent='▶︎';
  $('play').setAttribute('aria-label','Play');
}
function audioClips(){
  return original
    ? [{part:{buffer:mix},at:0,offset:0,length:mix.duration,stretch:1,gain:1,fadeIn:0,fadeOut:0}]
    : clips;
}
const level = part => original ? 1 : effective(part,stems);
function queueLoops(){
  const now=ctx.currentTime;
  playNodes=playNodes.filter(entry=>{
    if(entry.until>now) return true;
    disconnect(entry);
    return false;
  });
  const period=(end-start)/rate;
  if(nextLoop<now){
    const phase=(now-nextLoop)%period;
    const inProgress=start+phase*rate;
    playNodes.push(...scheduleClips(ctx,master,audioClips(),inProgress,end,now,rate,level,featured));
    nextLoop=now+period-phase;
  }
  while(nextLoop<now+1.25){
    playNodes.push(...scheduleClips(ctx,master,audioClips(),start,end,nextLoop,rate,level,featured));
    nextLoop+=period;
  }
}
async function play(){
  const request = ++playbackRequest;
  try { await ctx.resume(); } catch { notice('Audio playback could not start.'); return; }
  if(request !== playbackRequest || playing) return;
  position = position >= end-.005 ? start : Math.max(start,position);
  clockStart = ctx.currentTime+.025;
  playNodes=scheduleClips(ctx,master,audioClips(),position,end,clockStart,rate,level,featured);
  if(loop){
    nextLoop=clockStart+(end-position)/rate;
    queueLoops();
    loopTimer=setInterval(queueLoops,150);
  }
  playing = true;
  $('play').textContent='❚❚';
  $('play').setAttribute('aria-label','Pause');
}
function togglePlay(){if(playing) stop(); else play();}
function reposition(value){
  const resume = playing;
  stop();
  position = Math.max(start, Math.min(value,end));
  updatePosition();
  if(resume) play();
}
function toggleLoop(){
  const resume = playing;
  stop();
  loop = !loop;
  buttonState($('loop'),loop);
  if(resume) play();
}
function syncTrim(){
  $('start').max = (end-.03).toFixed(2);
  $('end').min = (start+.03).toFixed(2);
  $('end').max = arrangementLength.toFixed(3);
  $('start').value = start.toFixed(2);
  $('end').value = end.toFixed(2);
}
function trimTo(a,b){
  const resume = playing;
  stop();
  start = a; end = b;
  trimActive = start>0 || end<arrangementLength;
  if(position < start || position >= end) position = start;
  syncTrim();
  updatePosition();
  if(resume) play();
}
function frame(){
  if(playing){
    const p = current();
    if(!loop && p >= end){
      stop();
      position = end;
      updatePosition();
    }else updatePosition(p);
  }
  requestAnimationFrame(frame);
}

function openImport(){
  $('importStatus').textContent='';
  $('importDialog').showModal();
}
async function useFile(file){
  if(!file || importRunning) return;
  importRunning = true;
  $('importStatus').textContent='Decoding audio…';
  try{
    if(file.size > 100*1024*1024) throw Error('Choose an audio file under 100 MB.');
    await decode(await file.arrayBuffer(),file.name.replace(/\.[^.]+$/,''));
    $('importDialog').close();
  }catch(error){
    $('importStatus').textContent=error.name==='EncodingError'?'That audio format could not be decoded. Try an MP3 or WAV file.':error.message;
  }finally{
    importRunning=false;
    $('file').value='';
  }
}
async function useUrl(event){
  event.preventDefault();
  if(importRunning) return;
  const url = new URL($('url').value.trim());
  if(!['https:','http:'].includes(url.protocol)){ $('importStatus').textContent='Enter an HTTP or HTTPS audio link.'; return; }
  if(/(^|\.)(spotify\.com|soundcloud\.com|youtube\.com|youtu\.be)$/.test(url.hostname)){
    $('importStatus').textContent='This is a track page. Use an audio file or a direct audio URL.';
    return;
  }
  importRunning=true;
  $('loadLink').disabled=true;
  $('importStatus').textContent='Loading audio…';
  try{
    const res = await fetch(url,{signal:AbortSignal.timeout(45000)});
    if(!res.ok || (res.headers.get('content-type')||'').includes('text/html')) throw Error('This link did not return an audio file.');
    if(Number(res.headers.get('content-length'))>100*1024*1024) throw Error('Choose an audio file under 100 MB.');
    const bytes = await res.arrayBuffer();
    if(bytes.byteLength>100*1024*1024) throw Error('Choose an audio file under 100 MB.');
    let name = url.pathname.split('/').pop() || 'Linked audio';
    try { name = decodeURIComponent(name); } catch {}
    await decode(bytes,name.replace(/\.[^.]+$/,''));
    $('importDialog').close();
    $('url').value='';
  }catch(error){
    $('importStatus').textContent=error instanceof TypeError?'This host blocked the audio request. Download the file and import it here.':error.name==='EncodingError'?'This URL did not provide playable audio.':error.message;
  }finally{
    importRunning=false;
    $('loadLink').disabled=false;
  }
}
function cancelSeparation(){
  if(worker){worker.terminate();worker=null;}
  $('split').disabled=false;
  $('quickSplit').disabled=false;
  $('cancelSplit').hidden=true;
  $('splitProgress').hidden=true;
}
async function separate(){
  if(worker || sourceKind!=='file' || mode==='separated') return;
  if(mix.duration>600){notice('Stem separation supports up to 10 minutes. Import a shorter file to split.'); return;}
  const input = mix;
  const job = new Worker('./separator.js',{type:'module'});
  worker = job;
  $('split').disabled=true;
  $('quickSplit').disabled=true;
  $('cancelSplit').hidden=false;
  $('splitProgress').hidden=false;
  $('splitProgress').removeAttribute('value');
  notice('Preparing audio for separation…');
  job.onerror = () => {
    if(worker!==job) return;
    cancelSeparation();
    notice('The separation engine could not start. You can still edit and export the full mix.');
  };
  job.onmessage = ({data}) => {
    if(worker!==job) return;
    if(data.error){
      cancelSeparation();
      notice('AI separation failed. '+data.error+' Quick split is available.');
    }else if(data.outputs){
      const resume = playing;
      stop();
      cancelSeparation();
      const names = ['Drums','Bass','Other','Vocals'];
      const parts = data.outputs.map((channels,i) => {
        const buffer = ctx.createBuffer(2,channels[0].length,44100);
        channels.forEach((channel,c)=>buffer.copyToChannel(channel,c));
        return {label:names[i],buffer,color:colors[i],volume:1,solo:false,mute:false,peaks:peaks(buffer,440)};
      });
      replaceStems(parts,'separated');
      $('splitControls').hidden=true;
      $('original').hidden=false;
      notice('Four stems ready to mix.');
      if(resume) play();
    }else{
      notice(data.message);
      if(data.progress!==undefined) $('splitProgress').value=data.progress;
    }
  };
  try{
    const offline = new OfflineAudioContext(2,Math.ceil(input.duration*44100),44100);
    const node = offline.createBufferSource();
    node.buffer=input;
    node.connect(offline.destination);
    node.start();
    const rendered=await offline.startRendering();
    if(worker!==job) return;
    const channels = [rendered.getChannelData(0).slice(),rendered.getChannelData(1).slice()];
    job.postMessage(channels,channels.map(channel=>channel.buffer));
  }catch{
    if(worker!==job) return;
    cancelSeparation();
    notice('Could not prepare this track for separation.');
  }
}
async function exportAudio(){
  if(exporting || !mix) return;
  exporting = true;
  $('export').disabled=true;
  const file = title+' - '+(original?'original edit':'remix')+'.wav';
  const sampleRate=44100;
  try{
    const offline = new OfflineAudioContext(2,Math.max(1,Math.round((end-start)/rate*sampleRate)),sampleRate);
    const output=offline.createGain();
    output.gain.value=master.gain.value;
    output.connect(offline.destination);
    scheduleClips(offline,output,audioClips(),start,end,0,rate,level,featured);
    const rendered = await offline.startRendering();
    const url = URL.createObjectURL(encodeWav(rendered));
    const a=document.createElement('a');
    a.href=url;
    a.download=file;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    notice('WAV export ready.');
  }catch{
    notice('The export failed. Try a shorter trim range.');
  }finally{
    exporting=false;
    $('export').disabled=false;
  }
}

$('play').onclick=togglePlay;
$('rewind').onclick=()=>reposition(start);
$('forward').onclick=()=>reposition(current()+5);
$('loop').onclick=toggleLoop;
$('trim').onclick=()=>{
  trimOpen=!trimOpen;
  $('trimControls').hidden=!trimOpen;
  buttonState($('trim'),trimOpen);
  syncTrim();
};
$('start').onchange=()=>trimTo(Math.max(0,Math.min($('start').valueAsNumber||0,end-.03)),end);
$('end').onchange=()=>trimTo(start,Math.min(arrangementLength,Math.max($('end').valueAsNumber||arrangementLength,start+.03)));
$('resetTrim').onclick=()=>trimTo(0,arrangementLength);
$('seek').oninput=()=>reposition(+$('seek').value);
$('waveArea').onpointerdown=e=>{
  if(e.pointerType==='mouse' && e.button!==0) return;
  const box=$('waveArea').getBoundingClientRect();
  e.preventDefault();
  $('seek').focus({preventScroll:true});
  reposition((e.clientX-box.left)/box.width*arrangementLength);
};
$('speed').onchange=()=>{
  const resume=playing;
  stop();
  rate=+$('speed').value;
  if(resume) play();
};
$('volume').oninput=()=>{master.gain.value=+$('volume').value;};
$('original').onclick=()=>{
  const resume=playing;
  stop();
  original=!original;
  buttonState($('original'),original);
  refreshArrangement();
  if(resume) play();
};
$('openImport').onclick=$('sideImport').onclick=openImport;
$('closeImport').onclick=()=>$('importDialog').close();
$('drop').onclick=()=>$('file').click();
$('drop').ondragover=event=>event.preventDefault();
$('drop').ondrop=event=>{event.preventDefault();useFile(event.dataTransfer.files[0]);};
$('file').onchange=()=>useFile($('file').files[0]);
$('linkForm').onsubmit=useUrl;
$('export').onclick=exportAudio;
$('split').onclick=separate;
$('quickSplit').onclick=()=>{
  if(worker || sourceKind!=='file' || mode==='separated') return;
  if(mix.duration>600){notice('Quick split supports up to 10 minutes.');return;}
  const resume=playing;
  stop();
  try{
    const parts=splitLayers(ctx,mix).map(([label,buffer],i)=>({label,buffer,color:colors[i],volume:1,solo:false,mute:false,peaks:peaks(buffer,440)}));
    replaceStems(parts,'quick');
    $('quickSplit').hidden=true;
    $('original').hidden=false;
    notice('Four layers ready. Quick split uses frequency and stereo position, so parts can overlap.');
  }catch{
    notice('Could not split this track. Try a shorter clip.');
  }
  if(resume) play();
};
$('cancelSplit').onclick=()=>{cancelSeparation();notice('Separation canceled.');};
$('search').oninput=renderLibrary;
$('resetMix').onclick=()=>{
  for(const stem of stems){stem.mute=false;stem.solo=false;stem.volume=1;}
  updateGains(true);
};
document.addEventListener('keydown',e=>{
  if(e.code==='Space' && !e.repeat && !$('importDialog').open && !/^(INPUT|BUTTON|SELECT|TEXTAREA)$/.test(e.target.tagName)){
    e.preventDefault();
    togglePlay();
  }
});
new ResizeObserver(()=>{updatePosition();drawStems();}).observe($('waveArea'));
loadDemo(catalog[0]);
requestAnimationFrame(frame);
