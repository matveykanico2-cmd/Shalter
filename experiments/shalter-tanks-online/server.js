import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer, preview } from 'vite';

const PORT = Number(process.env.PORT || 5173);
const WORLD = { w: 1400, h: 900, cell: 50 };
const WALLS = [
  {x:270,y:170,w:180,h:70},{x:610,y:110,w:80,h:220},{x:930,y:180,w:210,h:70},
  {x:180,y:420,w:240,h:70},{x:510,y:390,w:100,h:120},{x:790,y:420,w:230,h:70},
  {x:1110,y:570,w:120,h:170},{x:390,y:650,w:220,h:70},{x:730,y:690,w:160,h:70}
];
const COLORS = ['#8ca56b','#b6a16c','#7794a7','#a88a69'];
const rooms = new Map();
let nextId = 1;

const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const angleDiff = (a,b) => Math.atan2(Math.sin(b-a),Math.cos(b-a));
const pointInWall = (x,y,r=0) => WALLS.some(w => x+r>w.x && x-r<w.x+w.w && y+r>w.y && y-r<w.y+w.h);
const freePoint = (x,y,r=22) => x>r && y>r && x<WORLD.w-r && y<WORLD.h-r && !pointInWall(x,y,r);
const lineClear = (a,b) => {
  const steps = Math.ceil(dist(a,b)/18);
  for(let i=1;i<steps;i++){const t=i/steps;if(pointInWall(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t,3))return false;}
  return true;
};
function safeName(value){return String(value||'Командир').replace(/[<>\u0000-\u001f]/g,'').trim().slice(0,16)||'Командир';}
function send(ws,data){if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify(data));}
function code(){let s='';const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';for(let i=0;i<6;i++)s+=chars[Math.floor(Math.random()*chars.length)];return s;}
function makeTank(name,team,isBot=false,kind='wolf'){
  const spawn=team===0?{x:140+Math.random()*110,y:390+Math.random()*120}:{x:1160+Math.random()*100,y:390+Math.random()*120};
  return {id:'t'+(nextId++),name,team,isBot,kind,x:spawn.x,y:spawn.y,angle:team===0?0:Math.PI,turret:team===0?0:Math.PI,
    hp:100,maxHp:100,alive:true,score:0,kills:0,deaths:0,color:COLORS[Math.floor(Math.random()*COLORS.length)],
    vx:0,vy:0,input:{},lastShot:0,respawnAt:0,path:[],pathAt:0,thinkAt:0,strafe:Math.random()<.5?-1:1,botSkill:.55+Math.random()*.4};
}
function createRoom(owner,name,kind='wolf'){
  const room={code:code(),players:new Map(),sockets:new Set(),bullets:[],chat:[],blue:0,red:0,created:Date.now(),started:true,endsAt:Date.now()+600000,winner:null,resultUntil:0,owner:null};
  const p=makeTank(name,0,false,kind);p.socket=owner;room.owner=p.id;room.players.set(p.id,p);room.sockets.add(owner);owner.room=room.code;owner.playerId=p.id;
  for(let i=0;i<5;i++){const team=i<2?0:1;const bot=makeTank(['Разведчик','Гром','Барс','Сокол','Кедр'][i],team,true);room.players.set(bot.id,bot);}
  rooms.set(room.code,room);return room;
}
function addHuman(room,ws,name,kind='wolf'){
  const bots=[...room.players.values()].filter(p=>p.isBot);
  if(bots.length){const b=bots[bots.length-1];room.players.delete(b.id);}
  const blue=[...room.players.values()].filter(p=>p.team===0).length;
  const red=[...room.players.values()].filter(p=>p.team===1).length;
  const p=makeTank(name,blue<=red?0:1,false,kind);p.socket=ws;room.players.set(p.id,p);room.sockets.add(ws);ws.room=room.code;ws.playerId=p.id;
  while(room.players.size<6){const n=room.players.size;const team=[...room.players.values()].filter(q=>q.team===0).length<3?0:1;const bot=makeTank(['Разведчик','Гром','Барс','Сокол','Кедр'][n%5],team,true);room.players.set(bot.id,bot);}
  return p;
}
function publicPlayer(p){return {id:p.id,name:p.name,team:p.team,isBot:p.isBot,kind:p.kind,x:p.x,y:p.y,angle:p.angle,turret:p.turret,hp:p.hp,alive:p.alive,score:p.score,kills:p.kills,deaths:p.deaths,color:p.color};}
function snapshot(room){return {type:'state',room:room.code,players:[...room.players.values()].map(publicPlayer),bullets:room.bullets.map(b=>({x:b.x,y:b.y,team:b.team})),blue:room.blue,red:room.red,chat:room.chat.slice(-5),time:Math.max(0,Math.ceil((room.endsAt-Date.now())/1000)),winner:room.winner};}
function broadcast(room){const data=JSON.stringify(snapshot(room));for(const ws of room.sockets)if(ws.readyState===WebSocket.OPEN)ws.send(data);}
function findPath(start,target){
  const size=WORLD.cell, cols=Math.floor(WORLD.w/size), rows=Math.floor(WORLD.h/size);
  const cell=(x,y)=>({x:clamp(Math.floor(x/size),0,cols-1),y:clamp(Math.floor(y/size),0,rows-1)});
  const s=cell(start.x,start.y),g=cell(target.x,target.y),key=(x,y)=>x+','+y;
  const open=[{...s,g:0,f:Math.abs(g.x-s.x)+Math.abs(g.y-s.y)}],came=new Map(),cost=new Map([[key(s.x,s.y),0]]),closed=new Set();
  while(open.length){
    open.sort((a,b)=>a.f-b.f);const cur=open.shift(),ck=key(cur.x,cur.y);
    if(closed.has(ck))continue;closed.add(ck);
    if(cur.x===g.x&&cur.y===g.y){const path=[];let k=ck;while(came.has(k)){const [x,y]=k.split(',').map(Number);path.unshift({x:(x+.5)*size,y:(y+.5)*size});k=came.get(k);}return path;}
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const x=cur.x+dx,y=cur.y+dy,k=key(x,y);if(x<0||y<0||x>=cols||y>=rows||closed.has(k)||pointInWall((x+.5)*size,(y+.5)*size,25))continue;
      const ng=cur.g+1;if(ng>=(cost.get(k)??Infinity))continue;cost.set(k,ng);came.set(k,ck);open.push({x,y,g:ng,f:ng+Math.abs(g.x-x)+Math.abs(g.y-y)});
    }
  }return [];
}
function nearestEnemy(room,p){let best=null,score=Infinity;for(const q of room.players.values()){if(q.team===p.team||!q.alive)continue;const d=dist(p,q);if(d<score){score=d;best=q;}}return best;}
function botInput(room,p,now){
  const target=nearestEnemy(room,p);if(!target)return {};
  const d=dist(p,target),desired=Math.atan2(target.y-p.y,target.x-p.x);
  const lead=Math.min(0.55,d/600),aimX=target.x+target.vx*lead*10,aimY=target.y+target.vy*lead*10;
  p.turret=Math.atan2(aimY-p.y,aimX-p.x);
  if(now>p.thinkAt){
    p.thinkAt=now+650+Math.random()*350;
    if(d>250||!lineClear(p,target))p.path=findPath(p,target);
    p.strafe=Math.random()<.5?-1:1;
  }
  let move=0,turn=0;
  if(p.path.length){
    const waypoint=p.path[0];if(dist(p,waypoint)<30)p.path.shift();
    else {const a=Math.atan2(waypoint.y-p.y,waypoint.x-p.x);turn=clamp(angleDiff(p.angle,a),-1,1);move=Math.abs(angleDiff(p.angle,a))<1.1?1:.25;}
  }
  if(d<210){move=-.45;turn+=p.strafe*.55;}
  else if(d<330){move=.18;turn+=p.strafe*.35;}
  const aimError=Math.abs(angleDiff(p.turret,desired));
  const canShoot=d<650&&lineClear(p,target)&&aimError<.22/p.botSkill;
  // Incoming shells trigger a short evasive turn.
  for(const b of room.bullets){if(b.team===p.team)continue;const bd=Math.hypot(b.x-p.x,b.y-p.y);if(bd<125){turn+=p.strafe*.9;move=1;break;}}
  return {move:clamp(move,-1,1),turn:clamp(turn,-1,1),fire:canShoot,aimX,aimY};
}
function moveTank(p,input,dt,now){
  if(!p.alive){if(now>=p.respawnAt){p.alive=true;p.hp=100;p.x=p.team===0?190:1210;p.y=400+Math.random()*100;p.angle=p.team===0?0:Math.PI;}return;}
  const turn=clamp(Number(input.turn)||0,-1,1),move=clamp(Number(input.move)||0,-1,1);
  p.angle+=turn*2.15*dt;
  const speed=move>=0?175:110,dx=Math.cos(p.angle)*move*speed*dt,dy=Math.sin(p.angle)*move*speed*dt;
  if(freePoint(p.x+dx,p.y,22))p.x+=dx;else p.vx=0;
  if(freePoint(p.x,p.y+dy,22))p.y+=dy;else p.vy=0;
  p.vx=dx/Math.max(dt,.001);p.vy=dy/Math.max(dt,.001);
  if(Number.isFinite(input.aimX)&&Number.isFinite(input.aimY))p.turret=Math.atan2(input.aimY-p.y,input.aimX-p.x);
  if(input.fire&&now-p.lastShot>850){p.lastShot=now;const a=p.turret;pRoomShot(p,a);}
}
let activeRoom=null;
function pRoomShot(p,a){if(!activeRoom)return;const muzzle=31;activeRoom.bullets.push({id:nextId++,x:p.x+Math.cos(a)*muzzle,y:p.y+Math.sin(a)*muzzle,vx:Math.cos(a)*510,vy:Math.sin(a)*510,team:p.team,owner:p.id,life:1.9});}
function updateRoom(room,dt,now){
  activeRoom=room;
  for(const p of room.players.values()){
    const input=p.isBot?botInput(room,p,now):(p.input||{});
    moveTank(p,input,dt,now);
  }
  activeRoom=null;
  for(let i=room.bullets.length-1;i>=0;i--){
    const b=room.bullets[i];b.x+=b.vx*dt;b.y+=b.vy*dt;b.life-=dt;let hit=false;
    if(b.x<0||b.y<0||b.x>WORLD.w||b.y>WORLD.h||pointInWall(b.x,b.y,3)||b.life<=0)hit=true;
    if(!hit)for(const p of room.players.values()){
      if(!p.alive||p.team===b.team||p.id===b.owner)continue;
      if(Math.hypot(p.x-b.x,p.y-b.y)<25){p.hp-=34;hit=true;if(p.hp<=0){p.alive=false;p.deaths++;p.respawnAt=now+3500;const killer=room.players.get(b.owner);if(killer){killer.kills++;killer.score+=100;}if(b.team===0)room.blue++;else room.red++;room.chat.push({name:'СИСТЕМА',text:p.name+' уничтожен'});}break;}
    }
    if(hit)room.bullets.splice(i,1);
  }
  if(room.winner!==null&&now>=room.resultUntil){room.winner=null;room.blue=0;room.red=0;}\n  if(now>room.endsAt||room.blue>=10||room.red>=10){room.winner=room.blue===room.red?null:(room.blue>room.red?0:1);room.resultUntil=now+6000;room.endsAt=now+600000;room.bullets=[];for(const p of room.players.values()){p.hp=100;p.alive=true;p.x=p.team===0?190:1210;p.y=420+Math.random()*70;}}
}
const tick=setInterval(()=>{const now=Date.now();for(const room of rooms.values()){updateRoom(room,.05,now);broadcast(room);}},50);
function handle(ws,msg){
  if(msg.type==='join'){
    const name=safeName(msg.name);let room=msg.room?rooms.get(String(msg.room).toUpperCase()):null;
    if(msg.room&&!room){send(ws,{type:'error',message:'Комната не найдена. Проверь код и попробуй снова.'});return;}
    if(!room)room=createRoom(ws,name,msg.kind);else addHuman(room,ws,name,msg.kind);
    send(ws,{type:'joined',room:room.code,playerId:ws.playerId,players:[...room.players.values()].map(publicPlayer)});
    broadcast(room);return;
  }
  const room=ws.room&&rooms.get(ws.room),p=room&&room.players.get(ws.playerId);if(!room||!p)return;
  if(msg.type==='input'){p.input={move:clamp(Number(msg.move)||0,-1,1),turn:clamp(Number(msg.turn)||0,-1,1),fire:!!msg.fire,aimX:clamp(Number(msg.aimX)||0,0,WORLD.w),aimY:clamp(Number(msg.aimY)||0,0,WORLD.h)};}
  if(msg.type==='chat'){const text=String(msg.text||'').replace(/[<>\u0000-\u001f]/g,'').trim().slice(0,100);if(text){room.chat.push({name:p.name,text});room.chat=room.chat.slice(-30);}}
  if(msg.type==='leave')ws.close();
}
async function main(){
  let httpServer;
  if(process.env.NODE_ENV==='production'){
    const server=await preview({preview:{host:'0.0.0.0',port:PORT}});
    httpServer=server.httpServer;
  }else{
    const vite=await createViteServer({server:{host:'0.0.0.0',port:PORT}});
    await vite.listen();httpServer=vite.httpServer;
  }
  const wss=new WebSocketServer({server:httpServer,path:'/ws'});
  wss.on('connection',ws=>{
    ws.on('message',raw=>{try{handle(ws,JSON.parse(raw.toString()));}catch{send(ws,{type:'error',message:'Некорректный пакет.'});}});
    ws.on('close',()=>{const room=ws.room&&rooms.get(ws.room);if(!room)return;room.sockets.delete(ws);room.players.delete(ws.playerId);if(![...room.players.values()].some(p=>!p.isBot)){rooms.delete(room.code);return;}while(room.players.size<6){const team=[...room.players.values()].filter(p=>p.team===0).length<3?0:1;const bot=makeTank('AI / резерв',team,true);room.players.set(bot.id,bot);}broadcast(room);});
  });
  console.log('Shalter Tanks server ready on port '+PORT);
}
main().catch(err=>{console.error(err);process.exit(1);});
