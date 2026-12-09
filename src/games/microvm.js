/* ScanDeck Micro VM: all rules are bytecode; this module provides generic opcodes and UI. */
export function parseMicroProgram(source){
  if(typeof source!=='string'||source.length>15||!source.startsWith('V1'))
    throw Error('Micro VM requires a V1 program no longer than 15 bytes.');
  const result=[];
  for(let pc=2;pc<source.length;pc++){
    const op=source[pc];let argument=0;
    if('RTL'.includes(op)){
      if(pc+1>=source.length||!(op==='L'?/^[0-9]$/:/^[1-9]$/).test(source[pc+1]))
        throw Error('Missing Micro VM instruction parameter.');
      argument=Number(source[++pc]);
      if(op==='R'&&argument<2)throw Error('Random-choice range must be 2 to 9.');
    }else if(!'DITC+X'.includes(op))throw Error('Unsupported Micro VM opcode.');
    result.push([op,argument]);
  }
  if(!result.length||result.at(-1)[0]!=='X'||result.length>12||
    !result.some(x=>x[0]==='I')||!result.some(x=>x[0]==='R')||
    !result.some(x=>x[0]==='D')||!result.some(x=>x[0]==='L'))
    throw Error('Micro VM needs a complete, bounded interactive program.');
  return result;
}

export async function executeMicroProgram(instructions,io){
  if(!Array.isArray(instructions)||instructions.length>12)throw Error('Invalid VM instructions.');
  let pc=0,round=1,score=0,target=1,choices=4,seconds=3,baseSeconds=3,selected=-1,correct=false;
  const endless=instructions.some(([op,n])=>op==='L'&&n===0);
  for(let step=0;step<100_000;step++){
    if(pc<0||pc>=instructions.length)throw Error('Micro VM program did not terminate.');
    const [opcode,arg]=instructions[pc++];
    if(opcode==='R'){
      choices=arg;
      const value=io.random(choices);
      if(!Number.isInteger(value)||value<0||value>=choices)throw Error('Invalid VM random value.');
      target=value+1;
    }else if(opcode==='D'){
      await io.display({target,choices,round,score,seconds});
    }else if(opcode==='T'){
      baseSeconds=arg;
      seconds=endless?Math.max(0.6,Math.round(baseSeconds*1000*Math.pow(0.94,score))/1000):baseSeconds;
    }else if(opcode==='I'){
      selected=await io.input(seconds);
    }else if(opcode==='C'){
      correct=selected===target;
    }else if(opcode==='+'){
      if(correct)score++;
    }else if(opcode==='L'){
      if(arg===0?correct:round<arg){round++;pc=0;}
    }else if(opcode==='X'){
      const result={score,rounds:round};
      await io.finish(result);
      return result;
    }else throw Error('Invalid VM opcode.');
  }
  throw Error('Micro VM execution limit exceeded.');
}

/* The preparation beat runs after the target is revealed and before the
   answer countdown starts. Taps during it are ignored and the answer
   deadline is measured only after it ends, so prep never spends the round. */
export const MICRO_VM_PREP_MS=800;
export const MICRO_VM_TICK_MS=60;

export function microVmHtml(source){
  const instructions=parseMicroProgram(source);
  const program=JSON.stringify(instructions);
  const execute='('+executeMicroProgram.toString()+')';
  return `<style>
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;min-height:100dvh;background:#0b1410;color:#ecf8e9;font:16px system-ui;display:grid;place-items:center;padding:20px}
main{width:min(450px,100%);text-align:center}
h1{font:800 clamp(32px,9vw,46px)/1.1 system-ui;letter-spacing:-.06em;margin:0 0 11px;color:#c9fa9b}
.intro{color:#a4b9a8;font:14px/1.5 system-ui;margin:0 0 24px}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 12px;color:#b7d3b9;font:700 12px system-ui;letter-spacing:.08em}
.goal{border:1px solid #3c6042;background:#17271c;border-radius:18px;padding:25px 10px;margin:0 0 18px}
.goal small{display:block;color:#b3ccb5;font:650 12px system-ui;letter-spacing:2px;margin:0 0 9px}
#target{display:block;color:#d3ff9e;font:800 clamp(60px,18vw,95px)/1 system-ui}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(66px,1fr));gap:10px}
.tiles button{border:1px solid #476847;background:#243c2b;color:#e1f7dc;border-radius:13px;min-height:90px;font:800 34px system-ui;cursor:pointer;touch-action:manipulation}
.tiles button:active{transform:scale(.96);background:#a4ed77;color:#0a170f}
.tiles button:focus-visible{outline:3px solid #c8f9a2;outline-offset:2px}
.tiles button:disabled{opacity:.5;cursor:default}
.clock{color:#d1fbb2;font:800 32px system-ui;margin:20px 0 5px;font-variant-numeric:tabular-nums}
.progress{height:7px;border-radius:8px;background:#2a3a2d;overflow:hidden}
#bar{width:100%;height:100%;background:#bdf28d;transform-origin:left}
#message{color:#bbd5c0;font:700 14px system-ui;min-height:22px;margin-top:16px}
#retry{display:inline-block;margin-top:18px;min-height:52px;border:0;border-radius:14px;padding:14px 34px;background:#c3f9a2;color:#0a170f;font:800 19px system-ui;cursor:pointer;touch-action:manipulation}
#retry:active{transform:scale(.97)}
</style>
<main><h1>POCKET REFLEX</h1><p class=intro>Tap the right number. Every point gives you less time.</p>
<div class=top><span id=round>ROUND 1</span><span id=score>0 POINTS</span></div>
<div class=goal><small>FIND THIS NUMBER</small><strong id=target>?</strong></div>
<div id=tiles class=tiles role=group aria-label="Choose a number"></div>
<div id=clock class=clock>3.0s</div><div class=progress><div id=bar></div></div>
<p id=message aria-live=polite>Get ready</p>
<button id=retry type=button style="display:none" aria-label="Start a new game">PLAY AGAIN</button></main>
<script>
const instructions=${program};
const totalRounds=instructions.find(([op])=>op==='L')?.[1]??1;
const PREP_MS=${MICRO_VM_PREP_MS};
const TICK_MS=${MICRO_VM_TICK_MS};
const $=id=>document.getElementById(id);
const tiles=$('tiles'),round=$('round'),score=$('score'),target=$('target'),
 clock=$('clock'),bar=$('bar'),message=$('message'),retryButton=$('retry');
let lastButtonOrder='';
// runToken names the current whole game; roundToken names the current
// round's input window. Every timer callback and click handler captures
// both values and stays inert when either has moved on (a new round or a
// restarted game), so stale countdowns and queued taps can never leak.
let runToken=0,roundToken=0;
// Exactly the timers owned by this document are tracked here; each round
// owns at most one preparation timer and one countdown interval, and every
// settle/teardown/restart cancels them all. The set therefore stays bounded
// no matter how many rounds or games are played.
const activeTimers=new Map();
function trackTimer(id,kind){activeTimers.set(id,kind);return id}
function schedule(fn,ms){
 const id=setTimeout(function(){activeTimers.delete(id);fn();},ms);
 return trackTimer(id,'timeout');
}
function heartbeat(fn,ms){
 const id=setInterval(fn,ms);
 return trackTimer(id,'interval');
}
function cancelTimer(id){
 if(id===0||id===null||id===undefined)return;
 const kind=activeTimers.get(id);
 if(kind==='interval')clearInterval(id);else clearTimeout(id);
 activeTimers.delete(id);
}
function cancelAllTimers(){
 for(const [id,kind] of activeTimers){
  if(kind==='interval')clearInterval(id);else clearTimeout(id);
 }
 activeTimers.clear();
}
function nowMs(){return typeof performance!=='undefined'&&performance.now?performance.now():Date.now()}
function setStyle(el,prop,value){if(el&&el.style)el.style[prop]=value}
function setTilesDisabled(disabled){
 for(const button of tiles.children)button.disabled=disabled;
}
function paintClock(left,seconds){
 const safe=Math.max(0,left);
 clock.textContent=safe.toFixed(1)+'s';
 setStyle(bar,'width',(seconds>0?Math.min(1,safe/seconds)*100:0)+'%');
}
const io={
 random(max){return Math.floor(Math.random()*max)},
 display(state){
  target.textContent=state.target;
  round.textContent='ROUND '+state.round+(totalRounds?' / '+totalRounds:'');
  score.textContent=state.score+' POINTS';
  clock.textContent=state.seconds.toFixed(1)+'s';
  setStyle(bar,'width','100%');
  setStyle(message,'color','');
  message.textContent='TAP THE MATCHING NUMBER';
  tiles.replaceChildren();
  const options=Array.from({length:state.choices},(_,i)=>i+1);
  // Fisher-Yates: every round rearranges the buttons, independently of the target.
  for(let i=options.length-1;i>0;i--){
   const j=Math.floor(Math.random()*(i+1));
   [options[i],options[j]]=[options[j],options[i]];
  }
  if(options.join(',')===lastButtonOrder&&options.length>1){
   [options[0],options[1]]=[options[1],options[0]];
  }
  lastButtonOrder=options.join(',');
  for(const n of options){
   const button=document.createElement('button');
   button.type='button';button.dataset.value=String(n);button.textContent=n;
   button.setAttribute('aria-label','Select number '+n);
   tiles.append(button);
  }
 },
 input(seconds){
  return new Promise(resolve=>{
   const myRun=runToken;
   const myRound=++roundToken;
   // prep -> answer -> done. Only the answer phase accepts a selection.
   let phase='prep';
   let settled=false;
   let prepTimer=0,clockTimer=0;
   const current=()=>myRun===runToken&&myRound===roundToken;
   const detach=()=>{
    if(prepTimer){cancelTimer(prepTimer);prepTimer=0}
    if(clockTimer){cancelTimer(clockTimer);clockTimer=0}
    tiles.onclick=null;
   };
   // A round settles at most once: whichever of a tap and the countdown
   // reaches settle first wins; the other becomes a guarded no-op. This is
   // what makes a zero-instant click and timeout produce one result only.
   const settle=value=>{
    if(settled||!current())return;
    settled=true;phase='done';
    detach();
    setTilesDisabled(true);
    resolve(value);
   };
   tiles.onclick=event=>{
    // Preparation taps are ignored entirely: no score, no settlement and
    // the answer deadline is not even running yet.
    if(phase!=='answer'||settled||!current())return;
    const node=event&&event.target;
    const button=node&&typeof node.closest==='function'?node.closest('button[data-value]'):null;
    if(button&&button.dataset&&button.dataset.value!==undefined)
      settle(Number(button.dataset.value));
   };
   // Phase 1: preparation. The target is already on screen but the choices
   // are locked and the answer clock stays at the full limit.
   setTilesDisabled(true);
   setStyle(message,'color','#f1e5a1');
   message.textContent='GET READY';
   clock.textContent=seconds.toFixed(1)+'s';
   setStyle(bar,'width','100%');
   prepTimer=schedule(()=>{
    prepTimer=0;
    if(settled||!current())return;
    // Phase 2: answering. The deadline is anchored here, so the prep beat
    // never consumes the player's answer time.
    phase='answer';
    setStyle(message,'color','');
    message.textContent='TAP THE MATCHING NUMBER';
    setTilesDisabled(false);
    const deadline=nowMs()+seconds*1000;
    const tick=()=>{
     if(settled||!current())return;
     const left=(deadline-nowMs())/1000;
     paintClock(left,seconds);
     if(left<=0){
      message.textContent='TIME UP';
      settle(-1);
     }
    };
    clockTimer=heartbeat(tick,TICK_MS);
    tick();
   },PREP_MS);
  });
 },
 finish(result){
  // Game over: advance the generation so any callback still queued from the
  // finished run is inert, then release every timer/handler/DOM remnant.
  runToken++;
  roundToken++;
  cancelAllTimers();
  tiles.onclick=null;
  tiles.replaceChildren();
  setStyle(message,'color','');
  target.textContent=String(result.score);
  round.textContent='GAME OVER';
  score.textContent=result.score+' POINTS';
  clock.textContent='FINISHED';
  setStyle(bar,'width','0%');
  message.textContent='PRESS RETRY TO BEAT YOUR SCORE';
  setStyle(retryButton,'display','');
 }
};
const runMicroProgram=${execute};
function startGame(){
 // A retry (or the first boot) is a brand-new session: invalidate the old
 // generation before touching the board, then start round one cleanly.
 runToken++;
 roundToken=0;
 cancelAllTimers();
 tiles.onclick=null;
 setStyle(retryButton,'display','none');
 target.textContent='?';
 round.textContent='ROUND 1';
 score.textContent='0 POINTS';
 clock.textContent='3.0s';
 setStyle(bar,'width','100%');
 setStyle(message,'color','');
 message.textContent='GET READY';
 const myRun=runToken;
 runMicroProgram(instructions,io).catch(error=>{
  if(myRun===runToken)message.textContent='PROGRAM ERROR';
 });
}
if(retryButton)retryButton.onclick=()=>startGame();
startGame();
</script>`;
}
