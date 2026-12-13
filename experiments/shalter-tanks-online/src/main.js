import './style.css';

const WORLD={w:1400,h:900};
const WALLS=[
{x:270,y:170,w:180,h:70},{x:610,y:110,w:80,h:220},{x:930,y:180,w:210,h:70},
{x:180,y:420,w:240,h:70},{x:510,y:390,w:100,h:120},{x:790,y:420,w:230,h:70},
{x:1110,y:570,w:120,h:170},{x:390,y:650,w:220,h:70},{x:730,y:690,w:160,h:70}
];
const TANKS={
wolf:{name:'Т-34М «ВОЛК»',color:'#91a86c',speed:54},
panther:{name:'ПАНТЕРА «РАЙН»',color:'#b2a06c',speed:48},
liberty:{name:'M4 «LIBERTY»',color:'#7e9aaa',speed:50},
lion:{name:'«ЛЬВЁНОК»',color:'#a78a6d',speed:34}
};
const $=s=>document.querySelector(s);
const home=$('#home'),roomScreen=$('#room-screen'),battleScreen=$('#battle-screen'),modal=$('#join-modal');
const canvas=$('#battlefield'),ctx=canvas.getContext('2d');
let socket=null,roomCode='',playerId='',selectedTank='wolf',state=null,keys={},mouse={x:700,y:450},fire=false,lastInput=0,chatSeen=0;
let joystick={x:0,y:0,id:null},mobileFire=false;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function show(screen){[home,roomScreen,battleScreen].forEach(s=>s.classList.toggle('hidden',s!==screen));}
function setStatus(text,ok=true){$('#server-status').textContent=text;$('#server-status').style.color=ok?'#91b97d':'#d18a58';}
function connect(){return new Promise((resolve,reject)=>{
  const protocol=location.protocol==='https:'?'wss://':'ws://';socket=new WebSocket(protocol+location.host+'/ws');
  const timeout=setTimeout(()=>reject(new Error('Сервер не отвечает. Запусти npm run dev.')),5000);
  socket.addEventListener('open',()=>{clearTimeout(timeout);setStatus('ОНЛАЙН');resolve();},{once:true});
  socket.addEventListener('error',()=>{clearTimeout(timeout);setStatus('НЕТ СВЯЗИ',false);reject(new Error('Не удалось подключиться к серверу.'));},{once:true});
  socket.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.type==='error'){$('#join-error').textContent=m.message;return;}if(m.type==='joined'){roomCode=m.room;playerId=m.playerId;$('#room-code').textContent=roomCode;$('#battle-room-code').textContent=roomCode;renderRoster(m.players);show(roomScreen);}if(m.type==='state'){state=m;renderState(m);}});
  socket.addEventListener('close',()=>{setStatus('ОТКЛЮЧЕНО',false);if(!battleScreen.classList.contains('hidden'))show(home);});
});}
async function join(room=''){
  $('#join-error').textContent='';
  const name=$('#player-name').value.trim()||'Командир';
  try{if(!socket||socket.readyState!==WebSocket.OPEN)await connect();socket.send(JSON.stringify({type:'join',name,room:room.toUpperCase(),kind:selectedTank}));modal.classList.add('hidden');}
  catch(e){$('#join-error').textContent=e.message;modal.classList.remove('hidden');}
}
$('#quick-play').onclick=()=>join('');
$('#open-room').onclick=()=>{modal.classList.remove('hidden');$('#room-input').value='';};
$('#modal-close').onclick=()=>modal.classList.add('hidden');
$('#join-form').onsubmit=e=>{e.preventDefault();join($('#room-input').value.trim());};
$('#room-back').onclick=()=>{if(socket)socket.close();show(home);};
$('#leave-room').onclick=()=>{if(socket)socket.close();show(home);};
$('#battle-leave').onclick=()=>{if(socket)socket.close();show(home);};
$('#launch').onclick=()=>{show(battleScreen);resize();};
$('#result-home').onclick=()=>{if(socket)socket.close();show(home);};
$('#copy-code').onclick=async()=>{try{await navigator.clipboard.writeText(roomCode);$('#copy-code').textContent='СКОПИРОВАНО';}catch{$('#copy-code').textContent=roomCode;}};
document.querySelectorAll('.tank-card').forEach(card=>card.onclick=()=>{document.querySelectorAll('.tank-card').forEach(c=>c.classList.remove('selected'));card.classList.add('selected');selectedTank=card.dataset.tank;});
function renderRoster(players){$('#roster').innerHTML=players.map(p=>'<div class="roster-row"><i class="team-dot t'+p.team+'"></i><b>'+escapeHtml(p.name)+'</b><span>'+(p.isBot?'AI-КОМАНДИР':'ИГРОК')+'</span><small>'+ (p.team===0?'СИНИЕ':'КРАСНЫЕ')+'</small></div>').join('');$('#roster-count').textContent=players.length+' / 6';}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function renderState(s){
  if(!battleScreen.classList.contains('hidden')){}else if(!roomScreen.classList.contains('hidden'))renderRoster(s.players);
  $('#blue-score').textContent=s.blue;$('#red-score').textContent=s.red;$('#battle-clock').textContent=Math.floor(s.time/60)+':'+String(s.time%60).padStart(2,'0');
  const me=s.players.find(p=>p.id===playerId);if(me){$('#hp-value').textContent=me.hp+'%';$('#hp-bar').style.width=me.hp+'%';$('#player-vehicle').textContent=TANKS[me.kind]?.name||TANKS[selectedTank].name;}
  $('#battle-roster').innerHTML=s.players.map(p=>'<div class="battle-roster-row '+(p.team===0?'blue':'red')+'"><i></i><span>'+escapeHtml(p.name)+'</span><b>'+p.kills+'</b></div>').join('');
  const chatSignature=JSON.stringify(s.chat);if(chatSignature!==chatSeen){chatSeen=chatSignature;$('#chat-log').innerHTML=s.chat.slice(-5).map(c=>'<span><b>'+escapeHtml(c.name)+':</b> '+escapeHtml(c.text)+'</span>').join('');}
  if(s.winner===0||s.winner===1){$('#battle-result').classList.remove('hidden');$('#result-title').textContent=s.winner===0?'ПОБЕДА':'ПОРАЖЕНИЕ';$('#result-copy').textContent='Команда '+(s.winner===0?'синих':'красных')+' выиграла раунд. Счёт: '+s.blue+' : '+s.red;}
}
$('#chat-form').onsubmit=e=>{e.preventDefault();const text=$('#chat-input').value.trim();if(text&&socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'chat',text}));$('#chat-input').value='';};
function resize(){const dpr=Math.min(devicePixelRatio||1,2),w=canvas.clientWidth,h=canvas.clientHeight;canvas.width=Math.floor(w*dpr);canvas.height=Math.floor(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);}
addEventListener('resize',resize);
function roundedRect(c,x,y,w,h,r){c.beginPath();c.roundRect(x,y,w,h,r);c.fill();}
function drawTank(p,scale){
  ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.angle);
  ctx.fillStyle='#1118';roundedRect(ctx,-27,-20,56,40,7);
  ctx.fillStyle='#343b35';roundedRect(ctx,-25,-22,50,44,7);
  ctx.fillStyle=p.color;roundedRect(ctx,-18,-17,36,34,6);
  ctx.fillStyle='#1d2822';roundedRect(ctx,-9,-11,19,22,4);
  ctx.restore();
  ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.turret);
  ctx.fillStyle='#222';roundedRect(ctx,0,-4,34,8,3);
  ctx.fillStyle=p.color;roundedRect(ctx,-12,-12,25,24,7);
  ctx.restore();
  if(p.hp<100){ctx.fillStyle='#111b';roundedRect(ctx,-24,-36,48,5,3);ctx.fillStyle=p.team===0?'#84c4ef':'#e18a71';roundedRect(ctx,-24,-36,48*p.hp/100,5,3);}
  ctx.fillStyle=p.team===0?'#a9d8fa':'#ffb49e';ctx.font='10px Inter, sans-serif';ctx.textAlign='center';ctx.fillText(p.name+(p.isBot?' · AI':''),p.x,p.y-43);
}
function draw(){
  requestAnimationFrame(draw);if(battleScreen.classList.contains('hidden')||!state)return;
  const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
  const me=state.players.find(p=>p.id===playerId);const center=me||{x:700,y:450};
  const scale=Math.min(w/900,h/620);ctx.clearRect(0,0,w,h);ctx.save();ctx.translate(w/2-center.x*scale,h/2-center.y*scale);ctx.scale(scale,scale);
  ctx.fillStyle='#28352d';ctx.fillRect(0,0,WORLD.w,WORLD.h);
  ctx.strokeStyle='#ffffff0a';ctx.lineWidth=1;for(let x=0;x<WORLD.w;x+=50){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,WORLD.h);ctx.stroke();}for(let y=0;y<WORLD.h;y+=50){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(WORLD.w,y);ctx.stroke();}
  for(const wall of WALLS){ctx.fillStyle='#111b17';ctx.fillRect(wall.x+6,wall.y+8,wall.w,wall.h);ctx.fillStyle='#6b7160';ctx.fillRect(wall.x,wall.y,wall.w,wall.h);ctx.fillStyle='#8c8d75';ctx.fillRect(wall.x+5,wall.y+5,wall.w-10,8);}
  ctx.strokeStyle='#c9d6b044';ctx.lineWidth=5;ctx.strokeRect(0,0,WORLD.w,WORLD.h);
  ctx.fillStyle='#4588b555';ctx.fillRect(35,335,95,230);ctx.fillStyle='#b35d4c55';ctx.fillRect(1270,335,95,230);
  for(const b of state.bullets){ctx.fillStyle=b.team===0?'#bce5ff':'#ffb18b';ctx.shadowBlur=14;ctx.shadowColor=ctx.fillStyle;ctx.beginPath();ctx.arc(b.x,b.y,5,0,Math.PI*2);ctx.fill();ctx.shadowBlur=0;}
  for(const p of state.players){if(p.alive)drawTank(p,scale);}
  ctx.restore();
  if(me){mouse.x=clamp(mouse.x,0,w);mouse.y=clamp(mouse.y,0,h);}
  const now=Date.now();if(now-lastInput>50&&socket?.readyState===WebSocket.OPEN){lastInput=now;const move=clamp((keys.KeyW||keys.ArrowUp?1:0)-(keys.KeyS||keys.ArrowDown?1:0)-joystick.y,-1,1);const turn=clamp((keys.KeyD||keys.ArrowRight?1:0)-(keys.KeyA||keys.ArrowLeft?1:0)+joystick.x,-1,1);const wx=center.x+(mouse.x-w/2)/scale,wy=center.y+(mouse.y-h/2)/scale;socket.send(JSON.stringify({type:'input',move,turn,fire:fire||mobileFire||keys.Space,aimX:wx,aimY:wy}));}
}
requestAnimationFrame(draw);
addEventListener('keydown',e=>{keys[e.code]=true;if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))e.preventDefault();});
addEventListener('keyup',e=>{keys[e.code]=false;});
canvas.addEventListener('pointermove',e=>{const r=canvas.getBoundingClientRect();mouse.x=e.clientX-r.left;mouse.y=e.clientY-r.top;});
canvas.addEventListener('pointerdown',e=>{if(e.button===0)fire=true;});
addEventListener('pointerup',()=>fire=false);
$('#mobile-fire').addEventListener('pointerdown',e=>{e.preventDefault();mobileFire=true;});
$('#mobile-fire').addEventListener('pointerup',()=>mobileFire=false);
$('#mobile-fire').addEventListener('pointercancel',()=>mobileFire=false);
const stick=$('#move-stick'),knob=stick.querySelector('i');
stick.addEventListener('pointerdown',e=>{joystick.id=e.pointerId;stick.setPointerCapture(e.pointerId);moveStick(e);});
stick.addEventListener('pointermove',e=>{if(e.pointerId===joystick.id)moveStick(e);});
function moveStick(e){const r=stick.getBoundingClientRect(),dx=e.clientX-r.left-r.width/2,dy=e.clientY-r.top-r.height/2,d=Math.hypot(dx,dy),k=Math.min(34,d);joystick.x=dx/Math.max(d,1)*k/34;joystick.y=dy/Math.max(d,1)*k/34;knob.style.transform='translate('+joystick.x*34+'px,'+joystick.y*34+'px)';}
function resetStick(){joystick.id=null;joystick.x=joystick.y=0;knob.style.transform='';}
stick.addEventListener('pointerup',resetStick);stick.addEventListener('pointercancel',resetStick);
document.querySelectorAll('.tank-card').forEach(c=>c.addEventListener('keydown',e=>{if(e.key==='Enter')c.click();}));
