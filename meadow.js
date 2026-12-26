// The hills, orchard, wildflowers and little cabin are drawn on a fixed pixel grid.
function meadow(night){
const canvas=document.getElementById('scene');
const w=canvas.width=Math.max(155,Math.round(innerWidth/Math.max(2,Math.round(innerHeight/340))));
const h=canvas.height=Math.round(innerHeight/Math.max(2,Math.round(innerHeight/340)));
const ctx=canvas.getContext('2d');let seed=3896;
const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
const r=(a,b)=>a+rand()*(b-a);
const box=(x,y,a,b,c)=>{ctx.fillStyle=c;ctx.fillRect(Math.floor(x),Math.floor(y),Math.ceil(a),Math.ceil(b))};
const oval=(x,y,rx,ry,c)=>{for(let j=-Math.floor(ry);j<=Math.floor(ry);j++){const d=Math.round(rx*Math.sqrt(Math.max(0,1-(j/ry)**2)));box(x-d,y+j,2*d+1,1,c)}};
const stroke=(x,y,u,v,c,k=1)=>{let n=Math.ceil(Math.hypot(u-x,v-y));for(let i=0;i<=n;i++)box(x+(u-x)*i/n,y+(v-y)*i/n,k,k,c)};
let sky=ctx.createLinearGradient(0,0,0,h*.54);
sky.addColorStop(0,night?'#192850':'#80c8ea');sky.addColorStop(.62,night?'#666697':'#b8e2ed');sky.addColorStop(1,night?'#ed9e87':'#fff0c9');box(0,0,w,h,sky);
if(night){for(let i=0;i<w/3;i++){let x=r(0,w),y=r(0,h*.36);box(x,y,1,1,'#fff7de');if(i%12===0){box(x-1,y,3,1,'#fff7de');box(x,y-1,1,3,'#fff7de')}}}
const sx=w*.68,sy=h*.175;
oval(sx,sy,22,22,night?'#fff3c51f':'#fff9ce4a');oval(sx,sy,16,16,night?'#fff7d7':'#fff9cf');
if(night)oval(sx+6,sy-5,14,14,'#414977');
function cloud(x,y,s){
const p=night?['#817399','#a68aa5','#c69da7']:['#d9e9e9','#f8f5de','#fffdf1'];
let parts=[[-28,5,15],[-12,0,18],[3,-8,21],[20,-3,15],[36,5,11],[50,7,6]];
for(let j=0;j<3;j++){for(let [a,b,c] of parts)oval(x+a*s,y+(b+3-j*3)*s,c*s,c*.68*s,p[j]);box(x-38*s,y+(7-j*3)*s,88*s,7*s,p[j])}
box(x-53*s,y+12*s,17*s,2,p[1]);box(x+50*s,y+14*s,16*s,1,p[1]);
}
cloud(w*.24,h*.22,.94);cloud(w*.82,h*.31,.72);cloud(w*.48,h*.11,.36);
if(w>400){cloud(-3,h*.31,.62);cloud(w*.97,h*.16,.52)}
const ridge=(y,a,f,phase,c)=>{for(let x=0;x<w;x++){let v=y+a*Math.sin(x/f+phase)+a*.4*Math.sin(x/(f*.39)+phase);box(x,v,1,h,c)}};
ridge(h*.405,10,41,1.8,'#93bbaf');ridge(h*.455,12,53,4,'#77a898');ridge(h*.50,8,36,1,'#649483');
function bush(x,y,z,p){
oval(x,y,z,z*.77,p[0]);for(let i=0;i<15;i++){let a=r(0,Math.PI*2),d=r(.2,.91)*z;let xx=x+Math.sin(a)*d,yy=y+Math.cos(a)*d*.65;oval(xx,yy,z*.34,z*.32,p[1]);if(yy<y+2)oval(xx-1,yy-2,z*.30,z*.26,p[2])}
for(let i=0;i<z*2;i++){let xx=r(-z,z),yy=r(-.9*z,.15*z);if(xx*xx+yy*yy<z*z)box(x+xx,y+yy,2,1,rand()<.55?p[3]:p[1])}}
const green=['#38634c','#4b8154','#73a954','#a9cb65'],lime=['#528246','#78a94e','#97c95b','#cedd76'];
for(let x=-4;x<w+10;x+=r(6,14))bush(x,h*.495+Math.sin(x/27)*4,r(8,17),rand()>.5?green:lime);
let ground=ctx.createLinearGradient(0,h*.48,0,h);ground.addColorStop(0,'#c3d971');ground.addColorStop(.5,'#a9cd65');ground.addColorStop(1,'#6fad50');box(0,h*.495,w,h,ground);
function fence(x,y){
for(let f=0;f<2;f++){box(x,y-13+f*7,22,4,'#936444');box(x,y-13+f*7,22,2,'#e7b46d');box(x,y-13+f*7,22,1,'#ffe3a0')}
box(x-1,y-17,6,19,'#875c3a');box(x,y-17,4,17,'#da955b');box(x,y-18,3,17,'#f7c77d');box(x+1,y-12,1,1,'#936444');box(x+1,y-5,1,1,'#936444')}
for(let x=-4;x<w;x+=21){if(Math.abs(x+10-w*.49)>w*.105)fence(x,h*.53)}
function cottage(x,y){
oval(x,y+1,44,6,'#90b65b');box(x-28,y-31,57,31,'#87513a');box(x-26,y-30,53,28,'#ffdc9d');
box(x+14,y-51,8,22,'#865b4d');box(x+15,y-50,6,17,'#cd9167');box(x+13,y-53,10,4,'#915b47');
for(let j=0;j<26;j++){const d=5+j*1.13;box(x-d-2,y-54+j,d*2+4,3,'#784832');box(x-d,y-54+j,d*2,2,j%5===4?'#ac5234':'#d66538');box(x-d,y-54+j,d*.59,1,'#ef9553')}
box(x-34,y-28,69,3,'#774731');box(x-26,y-25,53,3,'#e2ab69');
box(x-6,y-18,13,18,'#744937');box(x-4,y-16,9,15,'#a97042');box(x+2,y-9,2,2,'#ffde76');
for(let d of [-19,12]){box(x+d,y-18,10,11,'#865337');box(x+d+1,y-17,8,9,night?'#ffdd79':'#a3cfcd');box(x+d+4,y-17,2,9,'#93673e');box(x+d,y-13,10,1,'#93673e');box(x+d-1,y-7,12,2,'#93673e')}
box(x-8,y,17,2,'#ae855b');bush(x+27,y-2,8,lime);bush(x-27,y-2,6,green);
}
if(w>270)cottage(w*.775,h*.492);
for(let y=Math.floor(h*.50);y<h;y++){
 const t=(y-h*.50)/(h*.50),d=6+t*50;
 const x=w*(.50+.055*Math.sin(t*6+.1));
 box(x-d,y,d*2,1,'#c3cb6a');box(x-d*.86,y,d*1.72,1,'#e4cc82');
 for(let j=0;j<3;j++)box(x+r(-d,d),y,r(1,5),1,j===0?'#cdba71':'#f1dc94');
}
for(let i=0;i<w*h*.012;i++){
 let x=r(0,w),y=r(h*.5,h),t=(y-h*.5)/(h*.5);if(Math.abs(x-w*(.50+.055*Math.sin(t*6+.1)))<7+t*49)continue;
 let c=['#c6df74','#94bb58','#8fba56','#d4e079'][i%4];box(x,y,r(1,4),1,c);if(i%4===0){box(x+1,y-2,1,2,c);box(x-1,y-1,1,1,c)}
}
function tree(x,y,s){
 oval(x,y,51*s,9*s,'#648b4880');
 const trunk=(a,b,c,d,width)=>{stroke(x+a*s,y+b*s,x+c*s,y+d*s,'#654831',width*s);stroke(x+(a+2)*s,y+b*s,x+(c+2)*s,y+d*s,'#986039',width*s*.7);stroke(x+(a+4)*s,y+b*s,x+(c+4)*s,y+d*s,'#bb8350',width*s*.28)};
 trunk(-10,-17,-8,-95,18);trunk(-5,-55,30,-89,9);trunk(-10,-46,-32,-74,9);trunk(-24,-3,-6,-25,9);trunk(17,-1,-1,-20,7);
 for(let [dx,dy,z] of [[-35,-78,31],[32,-82,32],[9,-95,43],[-21,-112,34],[4,-129,35],[43,-103,23]])bush(x+dx*s,y+dy*s,z*s,green);
 for(let j=0;j<18;j++){let u=x+r(-44,44)*s,v=y-r(69,124)*s;oval(u,v,2*s,2*s,'#b24e2e');box(u-1,v-2,2,2,'#ffbc63')}
 bush(x-14*s,y-3,13*s,lime);bush(x+17*s,y-2,10*s,green);
}
tree(w*.055,h*.60,Math.min(1.3,h/250,w/290));tree(w*.97,h*.585,Math.min(.96,h/310,w/390));
function flower(x,y,s,i){
 let c=['#fffbdc','#ffbbaa','#ffe26c','#fffceb','#eca4bf'][i%5];
 box(x,y-5*s,s,6*s,'#578746');box(x-2*s,y-2*s,2*s,s,'#578746');box(x+s,y-3*s,2*s,s,'#749342');
 box(x-2*s,y-6*s,5*s,2*s,c);box(x-s,y-7*s,3*s,4*s,c);box(x,y-6*s,s,2*s,'#ed9635');
}
for(let i=0;i<w*.32;i++){let x=r(0,w),y=r(h*.55,h*.98);if(Math.abs(x-w*.5)>w*.18&&rand()<.8)flower(x,y,y>h*.79?1.3:.8,i)}
for(let x=-5;x<w+10;x+=r(10,25)){let y=h-(Math.abs(x-w*.5)/w)**3*190;bush(x,y,r(15,29),rand()>.5?green:lime);flower(x,y-13,1.6,Math.floor(r(0,5)))}
if(night){box(0,0,w,h,'#26245252');for(let i=0;i<28;i++){let x=rand()*w,y=r(h*.54,h*.93);oval(x,y,3,3,'#ffe67836');box(x,y,1.5,1.5,'#ffef97')}}
}
