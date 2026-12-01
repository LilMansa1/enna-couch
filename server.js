/* Enna Couch – zero-dependency Node backend. Run: node server.js  → http://localhost:3000
   The API only reads/writes through the `store` object below (a plain JSON file), so the
   storage can be swapped later without touching the routes. */
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||3000;
const DATA=process.env.DATA_DIR||__dirname; /* set DATA_DIR to a persistent disk path when hosting (e.g. /var/data) */
const PUB=path.join(__dirname,'public'),UP=path.join(DATA,'uploads'),DBF=path.join(DATA,'data','db.json');
const pad=n=>String(n).padStart(2,'0'),ld=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`,dayN=n=>{const d=new Date();d.setDate(d.getDate()+n);return ld(d)};
const cap=b=>b.rows*b.per,L='ABCDE',PH=/^(\+?254|0)[17]\d{8}$/,E=(m,c=400)=>Object.assign(new Error(m),{code:c});
fs.mkdirSync(UP,{recursive:true});fs.mkdirSync(path.dirname(DBF),{recursive:true});

/* ===== data access layer ===== */
let db;
const store={load(){const fresh=!fs.existsSync(DBF);db=fresh?seed():JSON.parse(fs.readFileSync(DBF,'utf8'));db.company=db.company||null;db.counter=db.counter||{};if(fresh)this.save()},
save(){const t=DBF+'.tmp';fs.writeFileSync(t,JSON.stringify(db,null,1));fs.renameSync(t,DBF)}};
const demo=()=>({buses:[{id:1,name:'Enna Express',reg:'KDA 123A',type:'Standard',rows:13,per:4,amen:'AC, Charging ports, Reclining seats',desc:'Our flagship coach for long-distance routes.',status:'available',img:'img/bus1.jpg'},
{id:2,name:'Enna Royale',reg:'KDB 456B',type:'Luxury',rows:11,per:4,amen:'AC, WiFi, Leather seats',desc:'Premium comfort with leather seating.',status:'assigned',img:'img/bus.jpg'}],
trips:[[3,'Nairobi','Mombasa',1,1,'08:00',9,1500],[4,'Nairobi','Kisumu',2,2,'21:00',8,1400],[5,'Nairobi','Nakuru',1,1,'14:00',3,800],[6,'Mombasa','Nairobi',2,1,'09:00',9,1500],[7,'Nairobi','Eldoret',3,2,'07:30',6,1200]].map(a=>({id:a[0],from:a[1],to:a[2],date:dayN(a[3]),bus:a[4],time:a[5],hrs:a[6],fare:a[7]}))});
const seed=()=>({seq:10,counter:{},company:null,buses:[],trips:[],bookings:[]});
const taken=id=>db.bookings.filter(b=>b.trip==id&&b.status!='Cancelled').flatMap(b=>b.pax.map(p=>p.seat));
const start=t=>new Date(t.date+'T'+t.time),end=t=>new Date(+start(t)+t.hrs*36e5),usable=b=>b&&['available','assigned'].includes(b.status);

/* ===== business logic ===== */
function createBooking(b){const t=db.trips.find(x=>x.id==b.trip),bus=t&&db.buses.find(x=>x.id==t.bus);
if(!t||!usable(bus)||start(t)<=new Date())throw E('This trip is not available for booking.');
const pax=Array.isArray(b.pax)?b.pax:[];if(!pax.length||pax.length>10)throw E('Select between 1 and 10 seats.');
const seen=new Set(),tk=taken(t.id);
pax.forEach(p=>{const m=/^(\d+)([A-E])$/.exec(p.seat||'');if(!m||+m[1]<1||+m[1]>bus.rows||L.indexOf(m[2])>=bus.per)throw E('Invalid seat '+p.seat);
if(seen.has(p.seat))throw E('Duplicate seat '+p.seat);seen.add(p.seat);if(tk.includes(p.seat))throw E(`Seat ${p.seat} was just booked by someone else. Please choose again.`);
if(String(p.name||'').trim().length<3||!PH.test(String(p.phone||'').replace(/\s/g,'')))throw E('Each passenger needs a full name and a valid phone number.')});
const method=b.method=='M-Pesa'?'M-Pesa':'Cash at office';if(method=='M-Pesa'&&!PH.test(String(b.phone||'').replace(/\s/g,'')))throw E('Enter a valid M-Pesa number.');
const d=ld(new Date()).replace(/-/g,''),n=db.counter[d]=(db.counter[d]||0)+1,paid=method=='M-Pesa'; /* M-Pesa is simulated: hook Daraja STK push + callback here */
const k={id:db.seq++,ref:`ENN-${d}-${String(n).padStart(4,'0')}`,trip:t.id,pax:pax.map(p=>({seat:p.seat,name:String(p.name).trim(),phone:String(p.phone).replace(/\s/g,'')})),total:pax.length*t.fare,method,pay:paid?'Paid':'Unpaid',status:paid?'Confirmed':'Pending',at:new Date().toISOString(),contact:String(pax[0].phone).replace(/\s/g,'')};
db.bookings.push(k);store.save();return k}
function addBus(b){if(db.company&&db.buses.length>=db.company.fleetSize)throw E(`Fleet target reached (${db.company.fleetSize} buses). Increase the number of buses in Company Profile to add more.`);const name=String(b.name||'').trim(),reg=String(b.reg||'').trim().toUpperCase();if(!name||!reg)throw E('Bus name and registration number are required.');
if(db.buses.some(x=>x.reg==reg))throw E('A bus with this registration number already exists.');const rows=+b.rows,per=+b.per;if(!(rows>=1&&rows<=20)||![3,4,5].includes(per))throw E('Invalid seat layout.');
const m=/^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(b.image||'');if(!m)throw E('Please upload a bus picture.');const buf=Buffer.from(m[2],'base64');if(buf.length>3e6)throw E('Image too large.');
const id=db.seq++,img=`uploads/bus-${id}.${m[1]=='jpeg'?'jpg':m[1]}`;fs.writeFileSync(path.join(UP,path.basename(img)),buf);
const x={id,name,reg,type:String(b.type||'Standard'),rows,per,amen:String(b.amen||''),desc:String(b.desc||''),status:['available','assigned','maintenance','inactive'].includes(b.status)?b.status:'available',img};db.buses.push(x);store.save();return x}
function addTrip(b){const bus=db.buses.find(x=>x.id==b.bus),from=String(b.from||'').trim(),to=String(b.to||'').trim(),t={id:db.seq++,from,to,date:b.date,time:b.time,hrs:+b.hrs,bus:+b.bus,fare:+b.fare};
if(!from||!to||from.toLowerCase()==to.toLowerCase())throw E('Departure and destination must be different.');if(!usable(bus))throw E('That bus is not available for trips.');
if(!(t.fare>0)||!(t.hrs>0))throw E('Fare and journey hours must be greater than zero.');if(isNaN(start(t))||start(t)<=new Date())throw E('Departure must be in the future.');
if(db.trips.some(o=>o.bus==t.bus&&start(o)<end(t)&&end(o)>start(t)))throw E('This bus already has an overlapping trip.');db.trips.push(t);store.save();return t}
function report(q){const from=q.get('from')||'0000-00-00',to=q.get('to')||'9999-99-99',g=q.get('group'),D=b=>ld(new Date(b.at)),inR=b=>D(b)>=from&&D(b)<=to;
const bk=db.bookings.filter(inR),live=bk.filter(b=>b.status!='Cancelled'),rt=b=>{const t=db.trips.find(x=>x.id==b.trip);return t?`${t.from} → ${t.to}`:'—'};
const key=d=>g=='month'?d.slice(0,7):g=='week'?(x=>{x.setDate(x.getDate()-(x.getDay()+6)%7);return ld(x)})(new Date(d+'T00:00')):d,ser={},rts={};
bk.forEach(b=>{const k=key(D(b)),s=ser[k]=ser[k]||{label:k,bookings:0,seats:0,revenue:0,cancelled:0};if(b.status=='Cancelled')return void s.cancelled++;s.bookings++;s.seats+=b.pax.length;if(b.pay=='Paid')s.revenue+=b.total;
const r=rts[rt(b)]=rts[rt(b)]||{route:rt(b),bookings:0,seats:0,revenue:0};r.bookings++;r.seats+=b.pax.length;if(b.pay=='Paid')r.revenue+=b.total});
const bus=db.buses.map(b=>{const ts=db.trips.filter(t=>t.bus==b.id&&t.date>=from&&t.date<=to),sold=ts.reduce((a,t)=>a+taken(t.id).length,0),c=ts.length*cap(b);return{name:b.name,reg:b.reg,trips:ts.length,sold,capacity:c,occ:c?Math.round(sold/c*100):0}});
const sold=bus.reduce((a,b)=>a+b.sold,0),c=bus.reduce((a,b)=>a+b.capacity,0);
return{summary:{bookings:live.length,seats:live.reduce((a,b)=>a+b.pax.length,0),revenue:live.filter(b=>b.pay=='Paid').reduce((a,b)=>a+b.total,0),pending:live.filter(b=>b.pay!='Paid').reduce((a,b)=>a+b.total,0),cancelled:bk.length-live.length,occupancy:c?Math.round(sold/c*100):0},
series:Object.values(ser).sort((a,b)=>a.label.localeCompare(b.label)),routes:Object.values(rts).sort((a,b)=>b.revenue-a.revenue),buses:bus,
cancelled:bk.filter(b=>b.status=='Cancelled').map(b=>({ref:b.ref,pax:b.pax.map(p=>p.name).join(', '),route:rt(b),amount:b.total,on:D(b)}))}}

/* ===== HTTP ===== */
const fails=new Map(),hash=(pw,salt)=>crypto.scryptSync(String(pw),salt,32).toString('hex'),pwOk=(pw,c)=>{try{return crypto.timingSafeEqual(Buffer.from(hash(pw,c.salt),'hex'),Buffer.from(c.hash,'hex'))}catch{return false}};
const tokens=new Map(),mint=()=>{const t=crypto.randomBytes(24).toString('hex');tokens.set(t,Date.now()+864e5);return t};
function setup(b){if(db.company)throw E('A company is already registered. Please log in.',403);const s=k=>String(b[k]||'').trim(),name=s('company'),adminName=s('adminName'),email=s('email'),phone=s('phone').replace(/\s/g,''),address=s('address'),fleet=parseInt(b.fleetSize,10);
if(name.length<2)throw E('Enter your company name.');if(adminName.length<3)throw E("Enter the administrator's full name.");if(!/^\S+@\S+\.\S+$/.test(email))throw E('Enter a valid email address.');if(!PH.test(phone))throw E('Enter a valid Kenyan phone number.');
if(address.length<2)throw E('Enter your business location.');if(!(fleet>=1&&fleet<=500))throw E('Number of buses must be between 1 and 500.');if(String(b.password||'').length<8)throw E('Password must be at least 8 characters.');
if(b.demo&&!db.buses.length)Object.assign(db,demo());const salt=crypto.randomBytes(16).toString('hex');
db.company={name,regNo:s('regNo'),adminName,email,phone,address,routes:s('routes'),fleetSize:Math.max(fleet,db.buses.length),salt,hash:hash(b.password,salt),createdAt:new Date().toISOString()};store.save();return mint()}
function editCompany(b){const c=db.company,n=String(b.name||'').trim(),ph=String(b.phone||'').replace(/\s/g,''),ad=String(b.address||'').trim(),f=parseInt(b.fleetSize,10);
if(n.length<2||ad.length<2)throw E('Company name and location are required.');if(!PH.test(ph))throw E('Enter a valid Kenyan phone number.');if(!(f>=1&&f<=500))throw E('Number of buses must be between 1 and 500.');
if(f<db.buses.length)throw E(`You already have ${db.buses.length} buses registered. Fleet size cannot be lower.`);Object.assign(c,{name:n,phone:ph,address:ad,fleetSize:f});store.save()}
const me=()=>{const c={...db.company};delete c.salt;delete c.hash;return c},send=(res,c,o)=>{res.writeHead(c,{'Content-Type':'application/json'});res.end(JSON.stringify(o))};
const authed=req=>(tokens.get((req.headers.authorization||'').slice(7))||0)>Date.now();
const body=req=>new Promise((ok,no)=>{let d='',n=0;req.on('data',c=>{n+=c.length;if(n>6e6){no(E('Request too large',413));req.destroy()}else d+=c});req.on('end',()=>{try{ok(d?JSON.parse(d):{})}catch{no(E('Invalid JSON'))}})});
async function api(req,res,u){const m=req.method,p=u.pathname.slice(4),ok=(o,c=200)=>send(res,c,o),id=+(p.split('/')[2]||0);
if(m=='GET'&&p=='/buses')return ok(db.buses);if(m=='GET'&&p=='/trips')return ok(db.trips.map(t=>({...t,taken:taken(t.id)})));
if(m=='GET'&&p=='/company'){const c=db.company;return ok(c?{registered:true,name:c.name,phone:c.phone,email:c.email,address:c.address}:{registered:false})}
if(m=='POST'&&p=='/setup')return ok({token:setup(await body(req))},201);
if(m=='POST'&&p=='/login'){const b=await body(req),c=db.company,ip=req.socket.remoteAddress,f=fails.get(ip)||{n:0,t:0};if(f.n>=5&&Date.now()-f.t<9e5)throw E('Too many attempts. Try again in 15 minutes.',429);
if(!c||String(b.email||'').trim().toLowerCase()!==c.email.toLowerCase()||!pwOk(b.password,c)){fails.set(ip,{n:f.n+1,t:Date.now()});throw E('Wrong email or password.',401)}fails.delete(ip);return ok({token:mint()})}
if(m=='POST'&&p=='/bookings')return ok(createBooking(await body(req)),201);
if(!authed(req))throw E('Please log in as admin.',401);
if(m=='GET'&&p=='/me')return ok(me());if(m=='PATCH'&&p=='/company'){editCompany(await body(req));return ok(me())}
if(m=='GET'&&p=='/bookings')return ok(db.bookings);if(m=='GET'&&p=='/reports')return ok(report(u.searchParams));
if(m=='POST'&&p=='/buses')return ok(addBus(await body(req)),201);if(m=='POST'&&p=='/trips')return ok(addTrip(await body(req)),201);
if(p.startsWith('/buses/')){const i=db.buses.findIndex(b=>b.id==id);if(i<0)throw E('Bus not found',404);
if(m=='PATCH'){const s=(await body(req)).status;if(!['available','assigned','maintenance','inactive'].includes(s))throw E('Invalid status');db.buses[i].status=s;store.save();return ok(db.buses[i])}
if(m=='DELETE'){if(db.trips.some(t=>t.bus==id))throw E("Remove this bus's trips first.");const b=db.buses.splice(i,1)[0];if(b.img.startsWith('uploads/'))fs.rmSync(path.join(UP,path.basename(b.img)),{force:true});store.save();return ok({ok:1})}}
if(p.startsWith('/trips/')&&m=='DELETE'){if(db.bookings.some(k=>k.trip==id&&k.status!='Cancelled'))throw E('This trip has active bookings. Cancel them first.');db.trips=db.trips.filter(t=>t.id!=id);store.save();return ok({ok:1})}
if(p.startsWith('/bookings/')&&m=='PATCH'){const k=db.bookings.find(b=>b.id==id);if(!k)throw E('Booking not found',404);const a=(await body(req)).action;
if(a=='paid'){k.pay='Paid';k.status='Confirmed';k.paidAt=new Date().toISOString()}else if(a=='cancel')k.status='Cancelled';else throw E('Unknown action');store.save();return ok(k)}
throw E('Not found',404)}
const MT={'.html':'text/html','.css':'text/css','.js':'text/javascript','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml'};
function serve(res,p){p=decodeURIComponent(p);if(p=='/')p='/index.html';const up=p.startsWith('/uploads/'),base=up?UP:PUB,f=path.normalize(path.join(base,up?p.slice(9):p));
if(!f.startsWith(base)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end('Not found')}res.writeHead(200,{'Content-Type':MT[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(res)}
store.load();
http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://x');if(u.pathname.startsWith('/api/'))await api(req,res,u);else serve(res,u.pathname)}catch(e){send(res,e.code>=400&&e.code<600?e.code:500,{error:e.message})}})
.listen(PORT,()=>console.log(`Enna Couch running → http://localhost:${PORT}  (admin: /admin.html)`));
