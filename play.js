'use strict';
const $=id=>document.getElementById(id);
const pet=$('pet'),field=$('field'),friend=$('friend'),shadow=$('shadow'),hint=$('hint'),M=window.PochiModelSpritesV2;
const motion=matchMedia('(prefers-reduced-motion: reduce)');
const iconShapes={
sprout:['...............','..........ddddd','.........dlllhd','.dddd...dlllhd.','.dhlld.dglggd..','..dhllldgggd...','...dgglddd.....','....dddgd......','.......d.......','.......d.......','.......d.......'],
Walk:['...dd........','..dggd.......','.dgllgd..dd..','.dgllgd.dggd.','.dgggd.dgllgd','..ddd..dgllgd','..dgd..dggggd','..ddd...dddd.','........dggd.','........dddd.'],
Jump:['.....dd......','....dwwd.....','...dwoowd....','..dwoooowd...','.dwoooooowd..','.dddwooWddd..','...dwoowd....','...dwoowd....','...dddddd....','..d......d...','.d..d..d..d..'],
Read:['.............','..ddd...ddd..','.dwwwd.dwwwd.','dhdwwwdwwwdhd','dhrdwwdwwdrhd','dhrrddddrrrhd','dhrrrhdhrrrhd','dhrrrhdhrrrhd','dhrrrhdhrrrhd','.dddrrdrrddd.','....ddddd....'],
Drink:['....ddddd....','....dbbbd....','....dwwwd....','...dwwwwwd...','..dwwwwwwwd..','..dwbbbbabd..','..dwbbaaaad..','..dwbaaaaad..','..dwaaaaaad..','..dwbaaaaad..','...ddddddd...'],
Nap:['.......dddd..','......dyyyd..','.....dyyyd...','....dyyyd....','...dyyyyd....','...dyyyyd..y.','...dyyyyydd..','...dyyyyyyydd','....dyyyyyyd.','.....dddddd..'],
Dance:['.........ddd.','.....ddddppd.','..dddppppppd.','..dppppdddd..','..dpddd...d..','..dpd.....d..','..dpd...ddpd.','..dpd..dpppd.','.ddpd..dpppd.','dpppd...ddd..','dpppd........','.ddd.........'],
More:['.............','.............','.............','.............','.dd..dd..dd..','dwwddwwddwwd.','dddddddddddd.','.dd..dd..dd..'],
Sun:['......d......','..d...d...d..','...d.....d...','.....ddd.....','....dyyyd....','d..dyyyyyd..d','....dyyyd....','.....ddd.....','...d.....d...','..d...d...d..','......d......'],
Expand:['ddddd...ddddd','dd.........dd','dd.........dd','dd.........dd','.............','.............','.............','.............','dd.........dd','dd.........dd','dd.........dd','ddddd...ddddd']
};
function icon(name,canvas=document.createElement('canvas')){
 const colors={d:'#434630',g:'#71a04c',l:'#b2d35e',h:'#ffc378',r:'#da694f',p:'#ef97a7',b:'#77cbe2',a:'#3da5cb',w:'#fff6d9',W:'#fff6d9',o:'#ff9956',y:'#ffcd57'};
 const lines=iconShapes[name];const n=Math.max(lines.length,...lines.map(l=>l.length));canvas.width=canvas.height=n;
 const c=canvas.getContext('2d');lines.forEach((line,i)=>[...line].forEach((v,j)=>{if(colors[v]){c.fillStyle=colors[v];c.fillRect(j+Math.floor((n-line.length)/2),i+Math.floor((n-lines.length)/2),1,1)}}));
 canvas.setAttribute('aria-hidden','true');return canvas;
}
icon('sprout',$('sprout'));$('light').append(icon('Nap'));$('expand').append(icon('Expand'));
let night=false,opened=false,paused=false,focus='Walk',timer=0,speech=0,raf=0,last=0,goal=null,drag=null,jumpAt=null,pose=null,expression='happy',debug=null,phase=0,distance=0,heading=Math.PI/2,settle=0,speed=0,sleepy=false,walkTimer=0;
let size=pet.offsetWidth,x=innerWidth*.50,y=innerHeight*.655;
const paths=new Map(),archives=new Map(),decoded=new Map();
let index,shown='',waiting='',attempt=0;
const imageURL=async name=>{
 if(paths.has(name))return paths.get(name);
 const [archive,start,len]=index[name];
 if(!archives.has(archive)){
  const p=fetch('clips/'+archive).then(r=>{if(!r.ok)throw Error('Frame download');return r.arrayBuffer()}).catch(e=>{archives.delete(archive);throw e});
  archives.set(archive,p);
 }
 const data=await archives.get(archive);if(paths.has(name))return paths.get(name);
 if(start+len>data.byteLength)throw Error('Incomplete animation');
 const url=URL.createObjectURL(new Blob([new Uint8Array(data,start,len)],{type:'image/webp'}));
 paths.set(name,url);return url;
};
async function frame(name){
 if(decoded.has(name))return decoded.get(name);
 const pic=new Image();pic.src=await imageURL(name);await pic.decode();
 if(decoded.size>=140)decoded.delete(decoded.keys().next().value);
 decoded.set(name,pic);return pic;
}
function warm(clip,view){
 const c=PochiV2Manifest.gaitClips[clip]||PochiV2Manifest.poseClips[clip];
 for(let i=0;i<c;i++)frame(file(clip,view,i)).catch(()=>{});
}
const file=(a,b,i)=>a+'-'+b+'-'+String(i).padStart(2,'0')+'.webp';
let lastRequest='';
function show(q){
 if(!index)return;
 const name=file(q.clip,q.view,q.index);
 const group=q.clip+':'+q.view;
 if(group!==lastRequest){lastRequest=group;warm(q.clip,q.view)}
 const sig=name+':'+q.flip;if(sig===waiting)return;waiting=sig;
 const set=pic=>{if(sig!==waiting||sig===shown)return;shown=sig;friend.src=pic.src;friend.style.transform=q.flip?'scaleX(-1)':'';attempt=0};
 if(decoded.has(name))set(decoded.get(name));else frame(name).then(set).catch(()=>{if(waiting===sig){waiting='';if(++attempt>=3){hint.classList.remove('away');hint.textContent='An animation could not load. Tap to retry.'}}});
}
function dismissHint(){hint.classList.add('away')}
function say(msg,ms=1600){clearTimeout(speech);$('bubble').hidden=!msg;if(msg){$('bubble').textContent=msg;
 const edge=$('bubble').offsetWidth/2+8;
 $('bubble').style.setProperty('--speech-shift',(Math.max(edge,Math.min(x,innerWidth-edge))-x)+'px');
 speech=setTimeout(()=>$('bubble').hidden=true,ms)}}
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function bound(a,b){
 const top=Math.max(innerHeight*.475,size*.87+12);
 const bottom=Math.max(top,Math.min(innerHeight*.825,$('actions').getBoundingClientRect().top-12));
 return {x:clamp(a,size*.28,innerWidth-size*.28),y:clamp(b,top,bottom)};
}
function updatePosition(jump=0){
 pet.style.transform='translate3d('+Math.round(x-size/2)+'px,'+Math.round(y-size*.89)+'px,0)';
 friend.style.top=-Math.round(jump)+'px';shadow.style.transform='scale('+(1-Math.max(0,jump)/size*.75)+')';
}
function awake(){
 clearTimeout(timer);if(!raf&&!document.hidden)raf=requestAnimationFrame(loop);
}
function reset(){
 goal=null;speed=0;jumpAt=null;debug=null;pose=null;expression='happy';settle=0;phase=0;distance=0;sleepy=false;
 clearTimeout(walkTimer);$('target').hidden=true;say('');
}
function highlight(name){
 focus=name;
 for(const b of document.querySelectorAll('[data-key]'))if(b.dataset.key!=='More')b.setAttribute('aria-pressed',String(name===b.dataset.key));
}
function walk(a,b,slow=false){
 const old=goal,prev=phase,travel=distance,vel=speed;reset();sleepy=slow;highlight(slow?'Sleepy walk':'Walk');
 const dest=bound(a,b);const dx=dest.x-x,dy=dest.y-y;
 if(Math.hypot(dx,dy)<3){awake();return}
 const angle=Math.atan2(dy,dx);
 if(old&&Math.cos(heading-angle)>.5){phase=prev;distance=travel;speed=vel}
 goal=dest;heading=angle;
 if(index){const view=M.direction(heading).view;warm(sleepy?'sleepy-walk':'walk',view);warm('start',view)}
 const t=$('target');t.style.left=dest.x+'px';t.style.top=dest.y+'px';t.hidden=false;awake();
}
function loop(now){
 raf=0;let dt=Math.min(.055,(now-last)/1000||.016);last=now;
 let jump=0,jumpVelocity=0,landing=0;
 if(goal){
  const dx=goal.x-x,dy=goal.y-y,rem=Math.hypot(dx,dy);heading=Math.atan2(dy,dx);
  const d=M.direction(heading),scale=size/144;
  speed=Math.min(speed+370*dt*scale,(sleepy?60:108)*d.stride/44.51*scale,Math.sqrt(800*scale*rem));
  const step=Math.min(rem,speed*dt),dl=step/scale;
  if(rem>0){x+=dx/rem*step;y+=dy/rem*step}
  phase=(phase+Math.max(0,dl-Math.max(0,5-distance))*Math.cos(d.angleError)/d.stride)%1;
  distance+=dl;
  if(rem-step<.5){x=goal.x;y=goal.y;goal=null;$('target').hidden=true;settle=now+180;speed=0}
 }
 if(jumpAt!==null){
  const t=(now-jumpAt)/610;
  if(t>=1.2){jumpAt=null;highlight('Walk')}
  else if(t>=1)landing=.1;
  else{jump=4*t*(1-t)*size*.27;jumpVelocity=t<.5?-1:1}
 }
 updatePosition(jump);
 const q=M.select({now,heading,phase,moving:!!goal,turning:false,gait:sleepy?'sleepy':'normal',startDistance:distance,
   jumpY:-jump*144/size,jumpVelocity,landing,dragging:!!drag?.active,gliding:false,reduce:motion.matches,
   pose,expression,debugExpression:debug,state:'idle',settleRemaining:Math.max(0,settle-now)/1000,arrivalPhase:phase});
 show(q);
 if(goal||jumpAt!==null||settle>now)awake();
 else if(!motion.matches&&!document.hidden){let d=q.interval||600;timer=setTimeout(awake,Math.max(24,d-now%d+2))}
}
function menu(on){
 opened=on;$('more').hidden=!on;
 document.querySelector('[data-key="More"]').setAttribute('aria-expanded',String(on));
}
const poses={Read:['reading','happy','One more page…'],Drink:['water_bottle','worried','Water break?'],Nap:['sleeping_pillow','sleepy','Zzz…'],Dance:['dancing','laughing','♪'],Laugh:['laughing_pose','laughing','Hehe!'],Charge:['charger','angry','Low battery!'],'Arms crossed':['arms_crossed','smug','Hmm…'],'Hold':['hold','worried','Oh!']};
function act(name){
 dismissHint();if(name==='More'){menu(!opened);return}menu(false);reset();highlight(name);
 if(name==='Walk'||name==='Sleepy walk'){
  walk(x>innerWidth*.5?innerWidth*.23:innerWidth*.77,innerHeight*.665,name!=='Walk');return;
 }
 heading=Math.PI/2;
 if(name==='Jump'){if(motion.matches){debug='laughing';say('Hop!');walkTimer=setTimeout(()=>{debug=null;highlight('Walk');awake()},750)}else jumpAt=performance.now()}
 else if(name==='Hold'){debug='worried';pose=null;say('Oh!')}
 else if(poses[name]){let line;[pose,expression,line]=poses[name];say(line)}
 else debug=name.toLowerCase();
 awake();
}
function button(target,name){
 const b=document.createElement('button');b.dataset.key=name;
 if(target==='actions')b.append(icon(name));
 b.append(document.createTextNode(name));b.addEventListener('click',()=>act(name));$(target).append(b);
}
for(const key of ['Walk','Jump','Read','Drink','Nap','Dance','More'])button('actions',key);
for(const name of ['Laugh','Arms crossed','Charge','Sleepy walk'])button('poses',name);
for(const name of ['Happy','Smug','Angry','Tired','Laughing','Judging','Worried','Sleepy'])button('moods',name);
menu(false);highlight('Walk');$('close').onclick=()=>menu(false);
field.addEventListener('pointerdown',e=>{
 if(e.button!==0||!e.isPrimary)return;
 if(opened){menu(false);return}
 dismissHint();
 if(e.target===friend){
  reset();heading=Math.PI/2;drag={id:e.pointerId,dx:e.clientX-x,dy:e.clientY-y,px:e.clientX,py:e.clientY,active:false};field.setPointerCapture(e.pointerId);awake();
 }else walk(e.clientX,e.clientY);
});
field.addEventListener('pointermove',e=>{
 if(drag?.id!==e.pointerId)return;
 if(!drag.active&&Math.hypot(e.clientX-drag.px,e.clientY-drag.py)<5)return;
 drag.active=true;const p=bound(e.clientX-drag.dx,e.clientY-drag.dy);x=p.x;y=p.y;awake();
});
function release(e){
 if(!drag||e.pointerId!==drag.id)return;
 const tap=!drag.active&&e.type==='pointerup';drag=null;
 if(tap)act('Jump');else{heading=Math.PI/2;highlight('Walk');awake()}
}
for(const event of ['pointerup','pointercancel','lostpointercapture'])field.addEventListener(event,release);
window.addEventListener('keydown',e=>{
 if(e.altKey||e.metaKey||e.ctrlKey)return;
 if(e.key==='Escape'){menu(false);return}
 if(e.key===' '&&e.target.tagName!=='BUTTON'){e.preventDefault();act('Jump');return}
 const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
 if(dir){e.preventDefault();dismissHint();menu(false);walk(x+dir[0]*size*.65,y+dir[1]*size*.38)}
});
$('light').onclick=()=>{night=!night;document.body.classList.toggle('night',night);meadow(night);
 $('light').replaceChildren(icon(night?'Sun':'Nap'));$('light').title=night?'Switch to daytime':'Switch to evening';$('light').setAttribute('aria-label',$('light').title)};
if(!document.fullscreenEnabled)$('expand').hidden=true;
$('expand').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{say('Full screen unavailable')}};
document.onfullscreenchange=()=>{$('expand').title=document.fullscreenElement?'Exit full screen':'Full screen';$('expand').setAttribute('aria-label',$('expand').title)};
let oldW=innerWidth,oldH=innerHeight;
function resize(){
 size=pet.offsetWidth;let p=bound(x*innerWidth/oldW,y*innerHeight/oldH);x=p.x;y=p.y;oldW=innerWidth;oldH=innerHeight;
 if(goal){goal=bound(goal.x,goal.y);$('target').style.left=goal.x+'px';$('target').style.top=goal.y+'px'}
 meadow(night);updatePosition();awake()
}
window.addEventListener('resize',resize);motion.addEventListener('change',awake);
document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;clearTimeout(timer)}else awake()});
for(let i=0;i<21;i++){const star=document.createElement('i');star.className='spark';star.style.cssText='left:'+Math.random()*100+'%;top:'+(49+Math.random()*40)+'%;animation-delay:-'+Math.random()*6+'s';$('sparks').append(star)}
resize();
async function init(){
 try{const r=await fetch('clips/index.json');if(!r.ok)throw Error('index');index=await r.json();warm('idle','v8');awake()}
 catch{hint.textContent='Couldn’t load the animation. Tap to retry.';hint.classList.remove('away');field.addEventListener('pointerdown',init,{once:true})}
}
init();
