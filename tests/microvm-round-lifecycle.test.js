import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {
 microVmHtml,
 MICRO_VM_PREP_MS as PREP_MS,
 MICRO_VM_TICK_MS as TICK_MS,
} from '../src/games/microvm.js';

/* These tests execute the exact <script> embedded in microVmHtml() inside a
   VM with a minimal DOM and a manually driven clock. Timer/input races are
   therefore deterministic instead of relying on real wall-clock flakiness. */

function extractBrowserScript(source){
 const open='<script>';
 const begin=source.indexOf(open);
 const end=source.indexOf('</script>',begin+open.length);
 assert.ok(begin>=0&&end>begin,'generated HTML must contain a browser script');
 return source.slice(begin+open.length,end);
}

function makeElement(id=''){
 const textLog=[];
 const el={
  id,
  _textContent:'',
  textLog,
  hidden:false,
  disabled:false,
  style:{},
  dataset:{},
  children:[],
  _onclick:null,
  set textContent(value){this._textContent=String(value);textLog.push(String(value));},
  get textContent(){return this._textContent;},
  setAttribute(){},removeAttribute(){},
  append(child){this.children.push(child);},
  replaceChildren(...nodes){this.children=nodes;},
  set onclick(fn){this._onclick=fn;},
  get onclick(){return this._onclick;},
  closest(selector){
   if(selector==='button[data-value]'&&this.dataset.value!==undefined)return this;
   return null;
  }
 };
 return el;
}

async function makeHarness(program){
 const html=microVmHtml(program);
 const byId=new Map();
 const get=id=>{
  if(!byId.has(id))byId.set(id,makeElement(id));
  return byId.get(id);
 };
 const tiles=get('tiles'),target=get('target'),round=get('round'),
  score=get('score'),clock=get('clock'),bar=get('bar'),message=get('message'),
  retry=get('retry');

 let now=0,nextId=1,created=0;
 const jobs=new Map();
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 const pump=async(times=3)=>{for(let i=0;i<times;i++)await flush();};

 const context={
  Math,JSON,console:{log(){},warn(){},error(){}},
  performance:{now:()=>now},
  setTimeout(fn,ms){const id=++nextId;created++;jobs.set(id,{fn,at:now+ms,period:0});return id;},
  clearTimeout(id){jobs.delete(id);},
  setInterval(fn,ms){const id=++nextId;created++;jobs.set(id,{fn,at:now+ms,period:ms});return id;},
  clearInterval(id){jobs.delete(id);},
  document:{getElementById:get,createElement:()=>makeElement()},
 };
 vm.createContext(context);
 vm.runInContext(extractBrowserScript(html),context,{timeout:5000});
 // The async VM reaches display()/input() through promise continuations.
 await pump();

 const advance=async ms=>{
  const stop=now+ms;
  let guard=100000;
  while(guard-->0){
   const due=[...jobs.entries()].filter(([,job])=>job.at<=stop)
    .sort((a,b)=>a[1].at-b[1].at||a[0]-b[0]);
   if(!due.length)break;
   const [id,job]=due[0];
   now=job.at;
   if(job.period>0)job.at=now+job.period;else jobs.delete(id);
   job.fn();
   // Drain promise continuations (settlement -> scoring -> next round arming).
   await pump(2);
  }
  now=stop;
  await pump(2);
 };

 const buttonFor=value=>tiles.children.find(b=>b.dataset.value===String(value));
 const click=value=>{
  const button=buttonFor(value);
  assert.ok(button,'a tile for value '+value+' must exist');
  assert.equal(typeof tiles._onclick,'function','the tile container has a click handler');
  tiles._onclick({target:button});
 };
 const clickButton=button=>tiles._onclick?.({target:button});
 const endPrep=()=>advance(PREP_MS);
 const activeTimerCount=()=>jobs.size;

 return {
  tiles,target,round,score,clock,bar,message,retry,
  advance,endPrep,click,clickButton,buttonFor,pump,activeTimerCount,
  get now(){return now;},setNow(value){now=value;},
  jobAt(id){return jobs.get(id)?.at},
  timerJobs:jobs,createdTimers:()=>created,
 };
}

test('A2: round one opens in a locked preparation phase; prep taps are ignored and do not start the clock',async()=>{
 const h=await makeHarness('V1R4T3DIC+L5X');
 assert.equal(h.message.textContent,'GET READY');
 assert.equal(h.message.style.color,'#f1e5a1');
 assert.ok(h.tiles.children.every(b=>b.disabled===true),'tiles stay disabled during prep');
 assert.equal(h.activeTimerCount(),1,'only the preparation timer is live');
 // Mash every tile (and invoke the delegated handler directly) during prep.
 for(let value=1;value<=4;value++)h.click(value);
 for(const button of h.tiles.children)h.clickButton(button);
 await h.pump();
 assert.equal(h.score.textContent,'0 POINTS');
 assert.equal(h.round.textContent,'ROUND 1 / 5');
 assert.equal(h.message.textContent,'GET READY');
 assert.equal(h.clock.textContent,'3.0s','the answer limit is previewed, not consumed');
 assert.equal(h.activeTimerCount(),1,'prep mashing creates no extra timer');

 await h.endPrep();
 assert.equal(h.message.textContent,'TAP THE MATCHING NUMBER');
 assert.equal(h.message.style.color,'');
 assert.ok(h.tiles.children.every(b=>b.disabled===false),'tiles enable when prep ends');
 assert.equal(h.clock.textContent,'3.0s','answer window starts at the full limit');
 assert.equal(h.activeTimerCount(),1,'only the countdown interval remains');
});

test('A1: one correct tap scores exactly once and advances exactly one round; rapid extra taps cannot double-count',async()=>{
 const h=await makeHarness('V1R4T3DIC+L5X');
 const firstTarget=Number(h.target.textContent);
 await h.endPrep();
 h.click(firstTarget);
 await h.pump();
 assert.equal(h.score.textContent,'1 POINTS','the correct tap scores exactly once');
 assert.equal(h.round.textContent,'ROUND 2 / 5');
 assert.ok(h.tiles.children.every(b=>b.disabled===true),'the settled round locks its tiles');
 assert.equal(h.activeTimerCount(),1,'round two owns exactly one prep timer');
 // Rapid follow-up clicks on every tile, including the winning one.
 for(let burst=0;burst<3;burst++)for(let value=1;value<=4;value++)h.click(value);
 await h.pump();
 assert.equal(h.score.textContent,'1 POINTS');
 assert.equal(h.round.textContent,'ROUND 2 / 5');
 assert.equal(h.activeTimerCount(),1,'no interval from round one survives into round two');

 // The next round still answers correctly and advances.
 const secondTarget=Number(h.target.textContent);
 await h.endPrep();
 h.click(secondTarget);
 await h.pump();
 assert.equal(h.score.textContent,'2 POINTS');
 assert.equal(h.round.textContent,'ROUND 3 / 5');
});

test('A1/A4: a wrong answer ends the endless game, tears down timers and rejects later clicks',async()=>{
 const h=await makeHarness('V1R4T3DIC+L0X');
 const targetValue=Number(h.target.textContent);
 const wrong=targetValue===1?2:1;
 await h.endPrep();
 const handler=h.tiles._onclick;
 const wrongButton=h.buttonFor(wrong);
 h.clickButton(wrongButton);
 await h.pump();
 assert.equal(h.round.textContent,'GAME OVER');
 assert.equal(h.score.textContent,'0 POINTS');
 assert.equal(h.message.textContent,'PRESS RETRY TO BEAT YOUR SCORE');
 assert.equal(h.retry.style.display,'','the in-game retry control is revealed');
 assert.equal(h.tiles._onclick,null,'the delegated handler is detached at game over');
 assert.equal(h.activeTimerCount(),0,'game over leaves no live timer');
 // A late/dispatched click on the old tile using the old handler must stay inert.
 handler({target:wrongButton});
 await h.pump();
 assert.equal(h.round.textContent,'GAME OVER');
 assert.equal(h.score.textContent,'0 POINTS');
 assert.equal(h.activeTimerCount(),0);
 // The detached container handler is gone; further dispatch is a no-op.
 h.clickButton(wrongButton);
 await h.pump();
 assert.equal(h.score.textContent,'0 POINTS');
});

test('A3: full countdown expiry produces one timeout result and a late tap cannot also score',async()=>{
 const h=await makeHarness('V1R4T3DIC+L0X');
 const targetValue=Number(h.target.textContent);
 await h.endPrep();
 const handler=h.tiles._onclick;
 const targetButton=h.buttonFor(targetValue);
 await h.advance(3000+TICK_MS);
 assert.ok(h.message.textLog.includes('TIME UP'),'the zero tick paints TIME UP');
 assert.equal(h.round.textContent,'GAME OVER','timeout ends the endless game');
 assert.equal(h.score.textContent,'0 POINTS');
 assert.equal(h.activeTimerCount(),0);
 // Simulate a click task reaching the old round after the timeout callback won.
 handler({target:targetButton});
 await h.pump();
 assert.equal(h.score.textContent,'0 POINTS','the late tap cannot add a point');
 assert.equal(h.round.textContent,'GAME OVER');
 assert.equal(h.activeTimerCount(),0);
});

test('A3: a tap dispatched at the zero boundary wins the single settlement and the pending zero tick is inert',async()=>{
 const h=await makeHarness('V1R4T3DIC+L0X');
 const targetValue=Number(h.target.textContent);
 await h.endPrep();
 // Advance to the last 60ms tick (display 0.1s); the deadline tick is still queued.
 await h.advance(3000-TICK_MS);
 assert.equal(h.clock.textContent,'0.1s');
 const deadline=h.now+TICK_MS;
 h.setNow(deadline); // the clock reaches the exact zero instant...
 h.click(targetValue); // ...and the click task is processed first.
 await h.pump();
 assert.equal(h.score.textContent,'1 POINTS','the tap is the single accepted outcome');
 assert.equal(h.round.textContent,'ROUND 2');
 assert.ok(!h.message.textLog.includes('TIME UP'),'the timeout result must not occur');
 assert.equal(h.activeTimerCount(),1,'the next round owns one prep timer');
 // Drain far past the old deadline: no stale zero callback can fire now.
 await h.advance(TICK_MS*5);
 assert.equal(h.score.textContent,'1 POINTS');
 assert.equal(h.round.textContent,'ROUND 2');
});

test('A1/A5: five finite rounds map rounds and scores one-to-one with exactly one live timer per round',async()=>{
 const h=await makeHarness('V1R4T3DIC+L5X');
 const counts=[];
 for(let roundIndex=1;roundIndex<=5;roundIndex++){
  const targetValue=Number(h.target.textContent);
  await h.endPrep();
  counts.push(h.activeTimerCount());
  h.click(targetValue);
  await h.pump();
  assert.equal(h.score.textContent,roundIndex+' POINTS');
  if(roundIndex<5)assert.equal(h.round.textContent,'ROUND '+(roundIndex+1)+' / 5');
 }
 assert.deepEqual(counts,[1,1,1,1,1],'each round has exactly one live timer at answer start');
 assert.equal(h.round.textContent,'GAME OVER');
 assert.equal(h.score.textContent,'5 POINTS');
 assert.equal(h.activeTimerCount(),0,'the finished game owns no timers');
 assert.equal(h.retry.style.display,'');
});

test('A4/A5: in-document retry starts a clean round one and repeated games never accumulate timers',async()=>{
 const h=await makeHarness('V1R4T3DIC+L0X');
 let maxLive=0;
 for(let game=0;game<20;game++){
  if(game>0){
   assert.equal(h.round.textContent,'GAME OVER');
   h.retry._onclick();
   await h.pump();
   assert.equal(h.round.textContent,'ROUND 1');
   assert.equal(h.score.textContent,'0 POINTS');
   assert.equal(h.target.textContent!=='?',true);
   assert.equal(h.message.textContent,'GET READY');
   assert.equal(h.retry.style.display,'none');
  }
  maxLive=Math.max(maxLive,h.activeTimerCount());
  assert.equal(h.activeTimerCount(),1,'fresh game arms exactly the prep timer');
  // A little wall time inside prep must not start the answer countdown.
  await h.advance(PREP_MS/2);
  assert.equal(h.message.textContent,'GET READY');
  assert.equal(h.activeTimerCount(),1);
  await h.advance(PREP_MS/2); // reach the prep boundary exactly
  assert.equal(h.message.textContent,'TAP THE MATCHING NUMBER');
  assert.equal(h.clock.textContent,'3.0s','restarted game gets the full fresh limit, not a stale deadline');
  maxLive=Math.max(maxLive,h.activeTimerCount());
  // Let the answer window expire: this game ends on timeout.
  await h.advance(3000+TICK_MS);
  assert.equal(h.round.textContent,'GAME OVER');
  assert.equal(h.score.textContent,'0 POINTS');
  assert.equal(h.activeTimerCount(),0,'every ended game releases all timers');
 }
 assert.ok(maxLive<=1,'live timer count stays bounded by one per round, observed max='+maxLive);
 assert.equal(h.activeTimerCount(),0);
 // The timer registry never retained cleared jobs across 20 games.
 assert.equal(h.timerJobs.size,0);
});

test('A6: countdown readings are finite, non-increasing and stay formatted while the answer phase runs',async()=>{
 const h=await makeHarness('V1R4T3DIC+L5X');
 await h.endPrep();
 const readings=[];
 for(let step=0;step<6;step++){
  await h.advance(100);
  readings.push(h.clock.textContent);
 }
 const seconds=readings.map(text=>Number(text.replace('s','')));
 for(let i=1;i<seconds.length;i++)
  assert.ok(seconds[i]<=seconds[i-1]+1e-9,'remaining time must never increase: '+readings.join(','));
 assert.ok(seconds.every(value=>Number.isFinite(value)&&value>=0));
 assert.ok(readings.every(text=>/^\d+\.\ds$/.test(text)),'clock keeps one-decimal stable formatting: '+readings.join(','));
});

test('the generated document keeps the shared executor contract and embeds the guard machinery',()=>{
 const html=microVmHtml('V1R4T3DIC+L0X');
 assert.match(html,/POCKET REFLEX/);
 assert.match(html,/FIND THIS NUMBER/);
 assert.match(html,/executeMicroProgram/);
 assert.match(html,/Math\.random\(\)\*\(i\+1\)/);
 assert.match(html,/lastButtonOrder=options\.join/);
 assert.match(html,/GET READY/);
 assert.match(html,/button\[data-value\]/);
 assert.match(html,/id=retry/);
 assert.match(html,/runToken/);
 assert.match(html,/cancelAllTimers/);
 assert.doesNotMatch(html,/ROUND 1 \/ 5/,'endless programs show no fixed total');
});
