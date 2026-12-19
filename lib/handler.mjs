import {randomBytes,randomInt,createHash,createHmac,scrypt as scryptCb,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {connectDatabase} from './db.mjs';
import venueConfig from '../data/venues.json' with {type:'json'};
import gameConfig from '../data/games.json' with {type:'json'};
const scrypt=promisify(scryptCb);
const SLOT_TIMES=Array.from({length:24},(_,i)=>{const h=i;return `${h%12||12}:00 ${h<12?'AM':'PM'}`});
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const id=()=>randomBytes(18).toString('hex'),sha=x=>createHash('sha256').update(x).digest('hex'),now=()=>Date.now(),normalize=s=>String(s??'').trim().toLowerCase();
const safeEq=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
class HttpError extends Error{constructor(status,message){super(message);this.status=status}}
function fail(status,msg){throw new HttpError(status,msg)}
function json(res,status,obj,extra={}){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...extra});return res.end(JSON.stringify(obj))}
async function body(req){
 if(!String(req.headers['content-type']||'').startsWith('application/json'))fail(415,'JSON request required.');
 let v,raw;
 try{
  const parsed=req.body;
  if(parsed!==undefined&&parsed!==null){
   if(typeof parsed==='string'||Buffer.isBuffer(parsed)){raw=String(parsed);if(Buffer.byteLength(raw)>24000)fail(413,'Request too large.');v=JSON.parse(raw)}
   else{v=parsed;if(Buffer.byteLength(JSON.stringify(v))>24000)fail(413,'Request too large.')}
  }else{let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>24000)fail(413,'Request too large.');chunks.push(c)}v=JSON.parse(Buffer.concat(chunks).toString('utf8'))}
 }catch(e){if(e instanceof HttpError)throw e;fail(400,'Invalid JSON request.')}
 if(!v||typeof v!=='object'||Array.isArray(v))fail(400,'Invalid JSON request.');return v;
}
const indiaDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function dateValid(date){if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<indiaDate()||date>new Date(Date.now()+120*86400000).toISOString().slice(0,10))return false;const t=new Date(date+'T00:00:00Z');return !Number.isNaN(t.getTime())&&t.toISOString().slice(0,10)===date}
function remainingSlots(date){
 if(date!==indiaDate())return SLOT_TIMES;
 const t=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date()),minute=Number(t.slice(0,2))*60+Number(t.slice(3,5));
 return SLOT_TIMES.filter(s=>{const m=/^(\d+):00 (AM|PM)$/.exec(s);return ((Number(m[1])%12)+(m[2]==='PM'?12:0))*60>minute});
}
function validateSlots(date,slots){if(!dateValid(date)||!Array.isArray(slots)||!slots.length||slots.length>SLOT_TIMES.length||slots.some(s=>!remainingSlots(date).includes(s)))fail(400,'Choose a valid future date and time slots.')}
async function passwordHash(p,salt){return (await scrypt(p,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024})).toString('hex')}
function maskEmail(e){const [a,b]=e.split('@');return a.slice(0,1)+'•••@'+b}
const parseSlots=b=>JSON.parse(b.slots);
const publicBooking=b=>({id:b.id,venue:b.venue_name,city:b.city,sport:b.sport,date:b.date,slots:parseSlots(b),price:Number(b.price_paise)/100,status:b.status,checkoutUrl:b.status==='pending'?b.link_url:null,expires:Number(b.expires),fee:b.fee_paise==null?null:Number(b.fee_paise)/100,refund:b.refund_paise==null?null:Number(b.refund_paise)/100,reference:b.payment_id||b.link_id||b.id,refundReference:b.refund_id,bookingMethod:b.booking_method,priceConfirmed:Number(b.price_confirmed)===1,createdAt:Number(b.created_at)});
const schema='playcircuit.';
function validVenues(list){return list.filter(v=>(v?.published===true||v?.directoryPublished===true)&&typeof v.id==='string'&&/^[a-z0-9_-]{1,64}$/i.test(v.id)&&typeof v.name==='string'&&typeof v.city==='string'&&typeof v.sport==='string'&&Number.isInteger(v.price)&&v.price>0&&v.price<=100000&&['badminton','cricket','padel','football','pickleball','tennis'].includes(v.img)).map(v=>({id:v.id,name:v.name,sport:v.sport,city:v.city,area:String(v.area||''),price:v.price,img:v.img,amenities:Array.isArray(v.amenities)?v.amenities.map(String):[],bookingEnabled:v.published===true&&v.bookingEnabled===true&&v.priceConfirmed===true,priceConfirmed:v.priceConfirmed===true,address:String(v.address||''),sourceUrl:typeof v.sourceUrl==='string'&&v.sourceUrl.startsWith('https://www.google.com/maps/search/?')?v.sourceUrl:'',rating:Number.isFinite(v.rating)&&v.rating>=0&&v.rating<=5?v.rating:null,reviewCount:Number.isInteger(v.reviewCount)&&v.reviewCount>=0?v.reviewCount:null,rank:Number.isInteger(v.rank)?v.rank:null}))}
export function createHandler(overrides={}){
 const env=overrides.env||process.env;
 const domain=env.VERCEL_ENV==='preview'?env.VERCEL_URL:env.VERCEL_PROJECT_PRODUCTION_URL||env.VERCEL_URL;
 const origin=new URL(env.PUBLIC_ORIGIN||(domain?'https://'+domain:'http://localhost:3000')).origin;
 if(!origin.startsWith('https://')&&!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))throw Error('PUBLIC_ORIGIN must use HTTPS.');
 const dbAvailable=!!(overrides.db||env.DATABASE_URL),getDb=()=>{if(!dbAvailable)fail(503,'Database not configured. Set DATABASE_URL and run the Supabase schema.');return overrides.db||connectDatabase(env)};
 const admins=new Set(String(env.ADMIN_EMAILS||'').split(',').map(normalize).filter(e=>EMAIL.test(e)));
 const isAdmin=a=>!!a&&admins.has(normalize(a.email));
 const publicAccount=a=>a?{id:a.id,name:a.name,username:a.username,email:a.email,isAdmin:isAdmin(a)}:null;
 const otpConfigured=!!(env.BREVO_API_KEY&&EMAIL.test(env.BREVO_SENDER_EMAIL||'')&&/^[0-9a-f]{64,}$/i.test(env.OTP_SECRET||''));
 const emailEnabled=dbAvailable&&(!!overrides.sendEmail||otpConfigured),secret=env.OTP_SECRET||randomBytes(32).toString('hex');
 const paymentsConfigured=env.PAYMENTS_ENABLED==='true'&&env.RAZORPAY_KEY_ID?.startsWith('rzp_live_')&&!!env.RAZORPAY_KEY_SECRET&&origin.startsWith('https://');
 const paymentsEnabled=dbAvailable&&(!!overrides.payRequest||!!paymentsConfigured),offlineBookingEnabled=dbAvailable&&env.OFFLINE_BOOKINGS_ENABLED!=='false';
 const venues=validVenues(overrides.venues||venueConfig),games=(overrides.games||gameConfig).filter(g=>g?.published===true&&typeof g.id==='string'&&Number.isInteger(g.spots)&&g.spots>0&&typeof g.name==='string');
 const hashOtp=(challenge,code)=>createHmac('sha256',secret).update(challenge+':'+code).digest('hex');
 async function limit(key,max,windowMs){
  const t=now(),row=await getDb().one(`INSERT INTO ${schema}rate_limits AS r(key,count,ends_at) VALUES ($1,1,$2)
   ON CONFLICT (key) DO UPDATE SET count=CASE WHEN r.ends_at<=$3 THEN 1 ELSE r.count+1 END,ends_at=CASE WHEN r.ends_at<=$3 THEN $2 ELSE r.ends_at END RETURNING count`,sha(key),t+windowMs,t);
  if(Number(row.count)>max)fail(429,'Too many requests. Please try again later.');
 }
 async function cleanup(){const db=getDb(),t=now();await db.exec('DELETE FROM playcircuit.otp_challenges WHERE deadline<$1',t);await db.exec('DELETE FROM playcircuit.sessions WHERE expires<$1',t);await db.exec('DELETE FROM playcircuit.rate_limits WHERE ends_at<$1',t)}
 function token(req){return String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('pc_session='))?.slice(11)||''}
 async function accountFrom(req){const t=token(req);if(!/^[0-9a-f]{64}$/.test(t)||!dbAvailable)return null;return getDb().one('SELECT a.* FROM playcircuit.accounts a JOIN playcircuit.sessions s ON s.user_id=a.id WHERE s.token_hash=$1 AND s.expires>$2',sha(t),now())}
 async function requireUser(req){const a=await accountFrom(req);if(!a)fail(401,'Log in to continue.');return a}
 async function requireAdmin(req){const a=await requireUser(req);if(!isAdmin(a))fail(403,'Admin access is restricted to authorized accounts.');return a}
 function cookie(t,age){return 'pc_session='+t+'; Path=/; HttpOnly; SameSite=Lax; '+(origin.startsWith('https://')?'Secure; ':'')+(age===undefined?'':'Max-Age='+age+'; ')}
 async function sendEmail(email,code){
  if(overrides.sendEmail)return overrides.sendEmail(email,code);
  if(!otpConfigured)fail(503,'Email verification is not configured.');
  let r;try{r=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'api-key':env.BREVO_API_KEY,'content-type':'application/json','accept':'application/json'},body:JSON.stringify({sender:{name:env.BREVO_SENDER_NAME||'PlayCircuit',email:env.BREVO_SENDER_EMAIL},to:[{email}],subject:'Your PlayCircuit verification code',htmlContent:'<h1>PlayCircuit</h1><p>Your verification code: <strong>'+code+'</strong></p><p>Expires in 5 minutes. Do not share this code.</p>',textContent:'Your PlayCircuit verification code: '+code+'. Expires in 5 minutes. Do not share it.'}),signal:AbortSignal.timeout(12000)})}catch{fail(503,'Unable to reach the email service.')}
  if(!r.ok){console.warn('Brevo send rejected, HTTP',r.status);fail(503,'Unable to send verification email. Check Brevo API key and sender.')}
 }
 function freshOtp(cid){const code=String(randomInt(0,1000000)).padStart(6,'0');return {code,hash:hashOtp(cid,code),expires:now()+300000,resend:now()+60000}}
 async function deliver(c,o){
  const db=getDb();
  try{await sendEmail(c.email,o.code)}catch(e){await db.exec('DELETE FROM playcircuit.otp_challenges WHERE id=$1 AND code_hash=$2',c.id,o.hash);if(e instanceof HttpError)throw e;fail(503,'Unable to send verification email. Check Brevo.')}
  const r=await db.exec('UPDATE playcircuit.otp_challenges SET busy=false WHERE id=$1 AND code_hash=$2',c.id,o.hash);
  if(!r.count)fail(409,'A newer verification request has replaced this code. Start again.');
  return {challengeId:c.id,email:maskEmail(c.email),expiresAt:o.expires,resendAt:o.resend};
 }
 async function startAuth(req,input,type){
  if(!emailEnabled)fail(503,'Email verification is unavailable. Configure DATABASE_URL, Brevo and OTP_SECRET.');
  const db=getDb(),ip=String(req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim().slice(0,80);
  await limit('authip:'+ip,20,600000);
  if(typeof input.password!=='string'||input.password.length>128||!input.password.length)fail(400,'Enter a valid password.');
  let row;
  if(type==='signup'){
   const username=normalize(input.username),email=normalize(input.email),name=String(input.name??'').trim();
   if(!name||name.length>50||!/^[a-z0-9._]{3,24}$/.test(username)||email.length>120||!EMAIL.test(email)||input.password.length<8)fail(400,'Enter a valid name, username, email and password of at least 8 characters.');
   if(input.password!==input.confirmPassword)fail(400,'Passwords do not match.');
   await limit('email:'+email,4,600000);
   if(await db.one('SELECT id FROM playcircuit.accounts WHERE username=$1 OR email=$2',username,email))fail(409,'This username or email is already registered. Log in instead.');
   const salt=randomBytes(16).toString('hex');row={id:id(),name,username,email,salt,password_hash:await passwordHash(input.password,salt),created_at:now()};
  }else{
   const key=normalize(input.identifier);if(!key||key.length>120)fail(400,'Enter your username or email.');
   await limit('login:'+key,8,600000);
   row=await db.one('SELECT * FROM playcircuit.accounts WHERE username=$1 OR email=$1',key);
   const calculated=await passwordHash(input.password,row?.salt||'00000000000000000000000000000000');
   if(!row||!safeEq(calculated,row.password_hash))fail(401,'Incorrect username/email or password.');
   await limit('email:'+row.email,4,600000);
   // The login challenge only needs the account ID, not another password hash copy.
   row={id:row.id,email:row.email};
  }
  await cleanup();
  const c={id:id(),email:row.email},o=freshOtp(c.id);
  await db.exec(`INSERT INTO playcircuit.otp_challenges AS c (id,email,data,kind,remember,deadline,code_hash,expires,resend_at,attempts,resends,busy)
    VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,0,0,true)
    ON CONFLICT(email) DO UPDATE SET id=EXCLUDED.id,data=EXCLUDED.data,kind=EXCLUDED.kind,remember=EXCLUDED.remember,deadline=EXCLUDED.deadline,code_hash=EXCLUDED.code_hash,expires=EXCLUDED.expires,resend_at=EXCLUDED.resend_at,attempts=0,resends=0,busy=true`,c.id,c.email,JSON.stringify(row),type,!!input.remember,now()+900000,o.hash,o.expires,o.resend);
  return deliver(c,o);
 }
 async function resend(input){
  const db=getDb(),cid=String(input.challengeId||'');
  if(!/^[a-f0-9]{36}$/.test(cid))fail(400,'Verification expired. Start again.');
  const item=await db.one('SELECT email FROM playcircuit.otp_challenges WHERE id=$1 AND deadline>$2',cid,now());if(!item)fail(400,'Verification expired. Start again.');
  await limit('resend:'+cid,6,600000);
  const o=freshOtp(cid),c=await db.tx(async t=>{
   const c=await t.one('SELECT * FROM playcircuit.otp_challenges WHERE id=$1 FOR UPDATE',cid);
   if(!c||Number(c.deadline)<=now())fail(400,'Verification expired. Start again.');
   if(c.busy||now()<Number(c.resend_at))fail(429,'Please wait before requesting another code.');
   if(Number(c.resends)>=3)fail(429,'Resend limit reached. Start again.');
   await t.exec('UPDATE playcircuit.otp_challenges SET code_hash=$1,expires=$2,resend_at=$3,attempts=0,resends=resends+1,busy=true WHERE id=$4',o.hash,o.expires,o.resend,cid);
   return c;
  });
  try{await limit('email:'+c.email,4,600000)}catch(e){await db.exec('DELETE FROM playcircuit.otp_challenges WHERE id=$1 AND code_hash=$2',cid,o.hash);throw e}
  return deliver(c,o);
 }
 async function verify(input,res){
  const db=getDb(),cid=String(input.challengeId||''),code=String(input.code||'').trim();
  if(!/^[a-f0-9]{36}$/.test(cid))fail(400,'Verification expired. Start again.');
  const result=await db.tx(async t=>{
   const c=await t.one('SELECT * FROM playcircuit.otp_challenges WHERE id=$1 FOR UPDATE',cid);
   const error=(status,message)=>({error:{status,message}});
   if(!c||Number(c.deadline)<=now())return error(400,'Verification expired. Start again.');
   if(c.busy)return error(409,'Verification request is processing.');
   if(Number(c.expires)<=now())return error(400,'The code expired. Request another code.');
   if(Number(c.attempts)>=5)return error(429,'Too many incorrect attempts. Request another code.');
   if(!/^\d{6}$/.test(code)||!safeEq(c.code_hash,hashOtp(cid,code))){
    await t.exec('UPDATE playcircuit.otp_challenges SET attempts=attempts+1 WHERE id=$1',cid);
    return error(400,Number(c.attempts)>=4?'Too many incorrect attempts. Request another code.':'Incorrect verification code.');
   }
   await t.exec('DELETE FROM playcircuit.otp_challenges WHERE id=$1',cid);
   const a=typeof c.data==='string'?JSON.parse(c.data):c.data;
   if(c.kind==='signup'){
    const inserted=await t.exec('INSERT INTO playcircuit.accounts(id,name,username,email,salt,password_hash,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',a.id,a.name,a.username,a.email,a.salt,a.password_hash,a.created_at);
    if(!inserted.count)return error(409,'This account already exists. Log in instead.');
   }
   const row=await t.one('SELECT * FROM playcircuit.accounts WHERE id=$1',a.id);if(!row)return error(401,'Account unavailable.');
   const tok=randomBytes(32).toString('hex'),age=c.remember?30*86400:12*3600;
   await t.exec('INSERT INTO playcircuit.sessions(token_hash,user_id,expires) VALUES ($1,$2,$3)',sha(tok),row.id,now()+age*1000);
   return {row,tok,age,remember:c.remember};
  });
  if(result.error)fail(result.error.status,result.error.message);
  return json(res,200,{account:publicAccount(result.row)},{'Set-Cookie':cookie(result.tok,result.remember?result.age:undefined)});
 }
 async function catalog(){
  const enriched=await Promise.all(games.map(async g=>({...g,joined:dbAvailable?Number((await getDb().one('SELECT count(*) AS n FROM playcircuit.game_joins WHERE game_id=$1',g.id)).n):0})));
  return {venues,games:enriched,emailEnabled,paymentsEnabled,offlineBookingEnabled};
 }
 async function pay(method,endpoint,payload){
  if(overrides.payRequest)return overrides.payRequest(method,endpoint,payload);
  if(!paymentsConfigured)fail(503,'Online payments are unavailable.');
  const r=await fetch('https://api.razorpay.com/v1/'+endpoint,{method,headers:{authorization:'Basic '+Buffer.from(env.RAZORPAY_KEY_ID+':'+env.RAZORPAY_KEY_SECRET).toString('base64'),'content-type':'application/json'},body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(12000)});
  if(!r.ok)fail(502,'Payment provider could not confirm the operation. Check My bookings before retrying.');
  return r.json();
 }
 const getBooking=bid=>getDb().one('SELECT * FROM playcircuit.bookings WHERE id=$1',bid);
 async function lockedRelease(t,b,status){await t.exec('UPDATE playcircuit.bookings SET status=$1 WHERE id=$2',status,b.id);await t.exec('DELETE FROM playcircuit.booked_slots WHERE booking_id=$1',b.id)}
 async function acquire(bid){
  const lease=id(),b=await getDb().one('UPDATE playcircuit.bookings SET processing_token=$1,processing_until=$2 WHERE id=$3 AND processing_until<$4 RETURNING *',lease,now()+120000,bid,now());
  return b?{b,lease}:null;
 }
 async function unlock(bid,lease){await getDb().exec('UPDATE playcircuit.bookings SET processing_token=NULL,processing_until=0 WHERE id=$1 AND processing_token=$2',bid,lease)}
 async function applyLease(b,lease,work){
  return getDb().tx(async t=>{
   const row=await t.one('SELECT * FROM playcircuit.bookings WHERE id=$1 FOR UPDATE',b.id);
   if(!row||row.processing_token!==lease)fail(409,'Booking is under review. Refresh.');
   return work(t,row);
  });
 }
 async function reconcileLocked(b,lease){
  if(!paymentsEnabled||!b.link_id||!['pending','refund_pending'].includes(b.status))return b;
  try{
   if(b.status==='refund_pending'){
    const list=await pay('GET','payments/'+encodeURIComponent(b.payment_id)+'/refunds');
    const match=(list.items||[]).find(x=>x.receipt==='r-'+b.id&&Number(x.amount)===Number(b.refund_paise)&&x.status!=='failed');
    if(match)await applyLease(b,lease,async(t,row)=>{if(row.status==='refund_pending'){await t.exec('UPDATE playcircuit.bookings SET refund_id=$1 WHERE id=$2',match.id,b.id);await lockedRelease(t,row,'cancelled')}});
   }else{
    const link=await pay('GET','payment_links/'+encodeURIComponent(b.link_id));
    if(link.status==='paid'&&link.reference_id===b.id&&Number(link.amount)===Number(b.price_paise)&&Number(link.amount_paid)===Number(b.price_paise)&&link.currency==='INR'){
     const paymentId=(link.payments||[]).find(p=>Number(p.amount)===Number(b.price_paise))?.payment_id;
     if(paymentId){const p=await pay('GET','payments/'+encodeURIComponent(paymentId));if(p.status==='captured'&&p.currency==='INR'&&Number(p.amount)===Number(b.price_paise))await applyLease(b,lease,async(t,row)=>{if(row.status==='pending')await t.exec('UPDATE playcircuit.bookings SET status=$1,payment_id=$2 WHERE id=$3','paid',paymentId,b.id)})}
    }else if(['expired','cancelled'].includes(link.status)&&Number(link.amount_paid||0)===0)await applyLease(b,lease,async(t,row)=>{if(row.status==='pending')await lockedRelease(t,row,link.status==='expired'?'expired':'cancelled')});
   }
  }catch{/* An uncertain provider response must not release slots. */}
  return getBooking(b.id);
 }
 async function reconcile(b){
  if(!paymentsEnabled||!b.link_id||!['pending','refund_pending'].includes(b.status))return b;
  const lock=await acquire(b.id);if(!lock)return getBooking(b.id);
  try{return await reconcileLocked(lock.b,lock.lease)}finally{await unlock(b.id,lock.lease)}
 }
 async function refreshExpired(){
  if(!paymentsEnabled)return;
  const b=await getDb().one("SELECT * FROM playcircuit.bookings WHERE status='pending' AND expires<$1 AND link_id IS NOT NULL AND processing_until<$1 ORDER BY expires LIMIT 1",now());
  if(b)await reconcile(b);
 }
 async function createBooking(a,input){
  const v=venues.find(x=>x.id===input.venueId);if(!v)fail(404,'This venue is not available.');
  const date=String(input.date||''),slots=Array.isArray(input.slots)?[...new Set(input.slots)]:[];
  validateSlots(date,slots);
  const method=input.paymentMethod??(paymentsEnabled&&v.bookingEnabled?'online':'offline');
  if(!['online','offline'].includes(method))fail(400,'Choose a valid payment method.');
  if(method==='online'&&!v.bookingEnabled)fail(403,'This venue must confirm availability and rate before online payment.');
  if(method==='online'&&!paymentsEnabled)fail(503,'Online payments are unavailable until merchant activation.');
  if(method==='offline'&&!offlineBookingEnabled)fail(503,'Offline requests are unavailable.');
  await limit('booking:'+a.id,8,600000);
  const bid=id(),request=method==='offline'&&!v.bookingEnabled,status=method==='online'?'creating':request?'requested':'confirmed_offline',amount=v.price*100*slots.length,expires=method==='online'?now()+30*60000:0,bookingMethod=request?'request':method;
  try{await getDb().tx(async t=>{
    // Serializes duplicate requests per account across serverless instances.
    await t.one('SELECT id FROM playcircuit.accounts WHERE id=$1 FOR UPDATE',a.id);
    const existing=await t.many("SELECT slots FROM playcircuit.bookings WHERE user_id=$1 AND venue_id=$2 AND date=$3 AND status IN ('requested','confirmed_offline','paid','pending','creating','review','refund_pending')",a.id,v.id,date);
    if(existing.some(r=>parseSlots(r).some(s=>slots.includes(s))))fail(409,'You already have a booking or request overlapping these slots.');
    for(const s of slots)if(await t.one('SELECT booking_id FROM playcircuit.booked_slots WHERE venue_id=$1 AND date=$2 AND slot=$3',v.id,date,s))fail(409,'One or more slots are already reserved.');
    await t.exec('INSERT INTO playcircuit.bookings(id,user_id,venue_id,venue_name,city,sport,date,slots,price_paise,status,created_at,expires,booking_method,price_confirmed) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',bid,a.id,v.id,v.name,v.city,v.sport,date,JSON.stringify(slots),amount,status,now(),expires,bookingMethod,v.priceConfirmed?1:0);
    if(!request)for(const s of slots)await t.exec('INSERT INTO playcircuit.booked_slots(venue_id,date,slot,booking_id) VALUES ($1,$2,$3,$4)',v.id,date,s,bid);
  })}catch(e){if(e.code==='23505')fail(409,'One or more slots are already reserved. Choose another time.');throw e}
  if(method==='offline')return publicBooking(await getBooking(bid));
  try{
   const link=await pay('POST','payment_links',{amount,currency:'INR',accept_partial:false,reference_id:bid,description:'PlayCircuit: '+v.name.slice(0,64),expire_by:Math.floor(expires/1000),notify:{sms:false,email:false},reminder_enable:false,callback_url:origin+'/?payment='+bid,callback_method:'get'});
   if(!link.id||!link.short_url)throw Error('Incomplete payment link.');
   const url=new URL(link.short_url);if(url.protocol!=='https:'||(!['rzp.io','razorpay.com','www.razorpay.com','rzp.link'].includes(url.hostname)&&!url.hostname.endsWith('.razorpay.com')))throw Error('Unexpected payment host.');
   await getDb().exec('UPDATE playcircuit.bookings SET status=$1,link_id=$2,link_url=$3 WHERE id=$4 AND status=$5','pending',link.id,link.short_url,bid,'creating');
   return publicBooking(await getBooking(bid));
  }catch{await getDb().exec("UPDATE playcircuit.bookings SET status='review' WHERE id=$1 AND status='creating'",bid);fail(502,'Payment link is under review. Do not retry or pay until confirmed.')}
 }
 async function cancelBooking(a,bid){
  const db=getDb();
  const offline=await db.tx(async t=>{
   const b=await t.one('SELECT * FROM playcircuit.bookings WHERE id=$1 AND user_id=$2 FOR UPDATE',bid,a.id);if(!b)fail(404,'Booking not found.');
   if(['requested','confirmed_offline'].includes(b.status)){await lockedRelease(t,b,'cancelled');return true}
   if(['cancelled','expired'].includes(b.status))return true;
   return false;
  });
  if(offline)return publicBooking(await getBooking(bid));
  const lock=await acquire(bid);if(!lock)fail(409,'This booking is being processed. Refresh My bookings.');
  try{
   let b=lock.b;if(b.status==='pending')b=await reconcileLocked(b,lock.lease);
   if(b.status==='pending'){
    if(!paymentsEnabled||!b.link_id)fail(503,'Online cancellation is unavailable.');
    const r=await pay('POST','payment_links/'+encodeURIComponent(b.link_id)+'/cancel',{});
    if(r.status!=='cancelled'||Number(r.amount_paid||0)!==0)fail(409,'Payment status could not be confirmed. Refresh My bookings.');
    await applyLease(b,lock.lease,(t,row)=>lockedRelease(t,row,'cancelled'));
   }else if(b.status==='paid'){
    if(!paymentsEnabled||!b.payment_id)fail(503,'The refund service is unavailable.');
    const fee=Math.round(Number(b.price_paise)*30/100),refund=Number(b.price_paise)-fee;
    await applyLease(b,lock.lease,async(t,row)=>{if(row.status!=='paid')fail(409,'Cancellation is already being processed.');await t.exec("UPDATE playcircuit.bookings SET status='refund_pending',fee_paise=$1,refund_paise=$2 WHERE id=$3",fee,refund,b.id)});
    let r;try{r=await pay('POST','payments/'+encodeURIComponent(b.payment_id)+'/refund',{amount:refund,speed:'normal',receipt:'r-'+b.id,notes:{booking_id:b.id}})}catch{fail(502,'Refund request is being reviewed. Do not submit it again.')}
    if(!r.id||Number(r.amount)!==refund||r.status==='failed')fail(502,'Refund is not confirmed. Contact admin.');
    await applyLease(b,lock.lease,async(t,row)=>{await t.exec('UPDATE playcircuit.bookings SET refund_id=$1 WHERE id=$2',r.id,b.id);await lockedRelease(t,row,'cancelled')});
   }else if(!['cancelled','expired'].includes(b.status))fail(409,'Booking is under payment-provider review.');
   return publicBooking(await getBooking(bid));
  }finally{await unlock(bid,lock.lease)}
 }
 async function adminList(url){
  const db=getDb(),page=Math.max(1,Math.min(100000,Math.floor(Number(url.searchParams.get('page'))||1))),q=String(url.searchParams.get('q')||'').trim().slice(0,100),status=String(url.searchParams.get('status')||'');
  const allowed=['requested','confirmed_offline','paid','pending','refund_pending','review','creating','cancelled','expired'],where=[],args=[];
  if(status&&allowed.includes(status)){args.push(status);where.push('b.status=$'+args.length)}
  if(q){args.push('%'+q+'%');const p='$'+args.length;where.push(`(b.venue_name ILIKE ${p} OR b.city ILIKE ${p} OR a.name ILIKE ${p} OR a.email ILIKE ${p} OR a.username ILIKE ${p} OR b.id ILIKE ${p})`)}
  const condition=where.length?' WHERE '+where.join(' AND '):'',from=' FROM playcircuit.bookings b JOIN playcircuit.accounts a ON b.user_id=a.id';
  const total=Number((await db.one('SELECT count(*) AS n'+from+condition,...args)).n);
  const rows=await db.many('SELECT b.*,a.name AS customer_name,a.username AS customer_username,a.email AS customer_email'+from+condition+' ORDER BY b.created_at DESC,b.id DESC LIMIT 50 OFFSET $'+(args.length+1),...args,(page-1)*50);
  const counts=Object.fromEntries((await db.many('SELECT status,count(*) AS n FROM playcircuit.bookings GROUP BY status')).map(r=>[r.status,Number(r.n)]));
  return {bookings:rows.map(r=>({...publicBooking(r),customer:{name:r.customer_name,username:r.customer_username,email:r.customer_email}})),total,page,pageSize:50,counts,onlinePaymentsEnabled:paymentsEnabled,offlineBookingEnabled};
 }
 async function adminListings(url){
  const db=getDb(),page=Math.max(1,Math.min(100000,Math.floor(Number(url.searchParams.get('page'))||1))),q=String(url.searchParams.get('q')||'').trim().slice(0,100),status=String(url.searchParams.get('status')||''),where=[],args=[];
  if(status&&['pending','approved','rejected'].includes(status)){args.push(status);where.push('l.review_status=$'+args.length)}
  if(q){args.push('%'+q+'%');const ph='$'+args.length;where.push(`(l.details ILIKE ${ph} OR a.name ILIKE ${ph} OR a.email ILIKE ${ph} OR l.id ILIKE ${ph})`)}
  const condition=where.length?' WHERE '+where.join(' AND '):'',from=' FROM playcircuit.listing_requests l JOIN playcircuit.accounts a ON l.user_id=a.id';
  const total=Number((await db.one('SELECT count(*) AS n'+from+condition,...args)).n);
  const rows=await db.many('SELECT l.*,a.name AS owner_name,a.email AS owner_email'+from+condition+' ORDER BY l.created_at DESC,l.id DESC LIMIT 50 OFFSET $'+(args.length+1),...args,(page-1)*50);
  const counts=Object.fromEntries((await db.many('SELECT review_status,count(*) AS n FROM playcircuit.listing_requests GROUP BY review_status')).map(r=>[r.review_status,Number(r.n)]));
  return {listings:rows.map(r=>{let d;try{d=JSON.parse(r.details)}catch{d={}}if(!d||typeof d!=='object'||Array.isArray(d))d={};return {id:r.id,name:String(d.name||''),city:String(d.city||''),sport:String(d.sport||''),price:Number(d.price)||0,address:String(d.address||''),phone:String(d.phone||''),description:String(d.description||''),owner:{name:r.owner_name,email:r.owner_email},status:r.review_status,note:r.review_note,createdAt:Number(r.created_at),reviewedAt:r.reviewed_at==null?null:Number(r.reviewed_at)}}),counts,total,page,pageSize:50};
 }
 async function reviewListing(admin,input){
  const lid=String(input.id||''),action=String(input.action||''),note=String(input.note||'').trim();
  if(!['approve','reject'].includes(action)||note.length>1000)fail(400,'Choose a review action and write a note of at most 1000 characters.');
  if(action==='approve'&&input.operatorVerified!==true)fail(400,'Confirm that you verified the venue operator.');
  if(action==='reject'&&!note)fail(400,'Enter a rejection reason.');
  await limit('listing-review:'+admin.id,60,600000);
  return getDb().tx(async t=>{
   const listing=await t.one('SELECT * FROM playcircuit.listing_requests WHERE id=$1 FOR UPDATE',lid);if(!listing)fail(404,'Venue submission not found.');
   if(listing.review_status!=='pending')fail(409,'This venue submission has already been reviewed.');
   const status=action==='approve'?'approved':'rejected';
   await t.exec('UPDATE playcircuit.listing_requests SET review_status=$1,review_note=$2,reviewed_by=$3,reviewed_at=$4 WHERE id=$5',status,note,admin.id,now(),lid);
   return {id:lid,status};
  });
 }
 async function adminAction(admin,input){
  const bid=String(input.id||''),action=String(input.action||'');await limit('admin:'+admin.id,60,600000);
  try{return await getDb().tx(async t=>{
   const b=await t.one('SELECT * FROM playcircuit.bookings WHERE id=$1 FOR UPDATE',bid);if(!b)fail(404,'Booking not found.');let details={};
   if(action==='approve'){
    if(b.status!=='requested')fail(409,'Only new requests can be confirmed.');
    if(input.venueConfirmed!==true||input.customerAgreed!==true)fail(400,'Confirm the venue accepted the reservation and the customer agreed to the rate.');
    const hourly=Number(input.hourlyPrice);if(!Number.isInteger(hourly)||hourly<1||hourly>100000)fail(400,'Enter confirmed hourly price.');
    const slots=parseSlots(b);validateSlots(b.date,slots);
    for(const slot of slots)await t.exec('INSERT INTO playcircuit.booked_slots(venue_id,date,slot,booking_id) VALUES ($1,$2,$3,$4)',b.venue_id,b.date,slot,bid);
    await t.exec("UPDATE playcircuit.bookings SET status='confirmed_offline',price_paise=$1,price_confirmed=1 WHERE id=$2",hourly*100*slots.length,bid);
    details={hourlyPrice:hourly,venueConfirmed:true,customerAgreed:true};
   }else if(action==='cancel'){
    if(!['requested','confirmed_offline'].includes(b.status))fail(409,'Only requests and unpaid offline bookings can be cancelled here.');
    if(b.status==='confirmed_offline'&&input.venueConfirmed!==true)fail(400,'Confirm that the venue acknowledged cancellation.');
    await lockedRelease(t,b,'cancelled');
   }else fail(400,'Choose a valid booking action.');
   await t.exec('INSERT INTO playcircuit.admin_booking_actions(id,booking_id,admin_id,action,details,created_at) VALUES ($1,$2,$3,$4,$5,$6)',id(),bid,admin.id,action,JSON.stringify(details),now());
   return publicBooking(await t.one('SELECT * FROM playcircuit.bookings WHERE id=$1',bid));
  })}catch(e){if(e.code==='23505')fail(409,'A selected slot is already reserved. Do not confirm a conflicting booking.');throw e}
 }
 return async function handler(req,res){
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');
  try{
   const url=new URL(req.url,origin),route=url.pathname==='/api/pc'?'/api'+String(url.searchParams.get('route')||''):url.pathname,method=req.method;
   if(!['GET','POST'].includes(method))fail(405,'Method not allowed.');
   if(method==='POST'&&req.headers.origin!==origin)fail(403,'Request origin is not allowed. Check PUBLIC_ORIGIN.');
   if(method==='GET'&&route==='/api/health'){
    let databaseReady=false;if(dbAvailable)try{await getDb().one('SELECT count(*) AS n FROM playcircuit.accounts');databaseReady=true}catch{}
    return json(res,databaseReady?200:503,{databaseReady,emailConfigured:otpConfigured||!!overrides.sendEmail,offlineBookingEnabled:databaseReady&&offlineBookingEnabled,onlinePaymentsEnabled:databaseReady&&paymentsEnabled});
   }
   if(method==='GET'&&route==='/api/catalog')return json(res,200,await catalog());
   if(method==='GET'&&route==='/api/session')return json(res,200,{account:publicAccount(await accountFrom(req))});
   if(method==='POST'&&['/api/auth/signup','/api/auth/login'].includes(route))return json(res,200,await startAuth(req,await body(req),route.endsWith('signup')?'signup':'login'));
   if(method==='POST'&&route==='/api/auth/resend')return json(res,200,await resend(await body(req)));
   if(method==='POST'&&route==='/api/auth/verify')return await verify(await body(req),res);
   if(method==='POST'&&route==='/api/auth/logout'){await body(req);const t=token(req);if(/^[a-f0-9]{64}$/.test(t)&&dbAvailable)await getDb().exec('DELETE FROM playcircuit.sessions WHERE token_hash=$1',sha(t));return json(res,200,{ok:true},{'Set-Cookie':cookie('',0)})}
   if(method==='GET'&&route==='/api/slots'){
    const vid=url.searchParams.get('venue'),date=url.searchParams.get('date'),v=venues.find(v=>v.id===vid);if(!v||!dateValid(date))fail(400,'Choose a valid venue and booking date.');
    if(!v.bookingEnabled&&!offlineBookingEnabled)fail(403,'Reservation requests unavailable.');
    await refreshExpired();
    const future=remainingSlots(date),held=(await getDb().many('SELECT slot FROM playcircuit.booked_slots WHERE venue_id=$1 AND date=$2',vid,date)).map(x=>x.slot);
    return json(res,200,{slots:SLOT_TIMES,unavailable:SLOT_TIMES.filter(t=>!future.includes(t)||held.includes(t)),availabilityType:v.bookingEnabled?'managed':'request'});
   }
   if(method==='GET'&&route==='/api/admin/listings'){await requireAdmin(req);return json(res,200,await adminListings(url))}
   if(method==='POST'&&route==='/api/admin/listings/action'){const a=await requireAdmin(req);return json(res,200,await reviewListing(a,await body(req)))}
   if(method==='GET'&&route==='/api/admin/bookings'){await requireAdmin(req);return json(res,200,await adminList(url))}
   if(method==='POST'&&route==='/api/admin/bookings/action'){const a=await requireAdmin(req);return json(res,200,{booking:await adminAction(a,await body(req))})}
   if(method==='GET'&&route==='/api/bookings'){
    const a=await requireUser(req),db=getDb();
    const sql="SELECT * FROM playcircuit.bookings WHERE user_id=$1 AND status NOT IN ('cancelled','expired') ORDER BY created_at DESC";
    let rows=await db.many(sql,a.id);
    // At most one reconciliation per request to fit the function time limit.
    const candidate=rows.find(b=>['pending','refund_pending'].includes(b.status));if(candidate&&paymentsEnabled){await reconcile(candidate);rows=await db.many(sql,a.id)}
    return json(res,200,{bookings:rows.map(publicBooking)});
   }
   if(method==='POST'&&route==='/api/bookings'){const a=await requireUser(req);return json(res,201,{booking:await createBooking(a,await body(req))})}
   if(method==='POST'&&route==='/api/bookings/cancel'){const a=await requireUser(req),input=await body(req);return json(res,200,{booking:await cancelBooking(a,String(input.id||''))})}
   if(method==='POST'&&route==='/api/listing-requests'){
    const a=await requireUser(req),input=await body(req),name=String(input.name||'').trim(),city=String(input.city||'').trim(),sport=String(input.sport||'').trim(),price=Number(input.price);
    if(!name||name.length>80||!city||city.length>80||!sport||sport.length>40||!Number.isInteger(price)||price<1||price>100000)fail(400,'Enter valid listing details.');
    const address=String(input.address||'').trim(),phone=String(input.phone||'').trim(),description=String(input.description||'').trim();
    if(address.length>300||phone.length>30||(phone&&!/^[+0-9 ()-]{7,30}$/.test(phone))||description.length>1000)fail(400,'Enter a valid venue address, phone number and description.');
    await limit('listing:'+a.id,5,3600000);await getDb().exec('INSERT INTO playcircuit.listing_requests(id,user_id,details,created_at) VALUES ($1,$2,$3,$4)',id(),a.id,JSON.stringify({name,city,sport,price,address,phone,description}),now());return json(res,201,{ok:true});
   }
   if(method==='GET'&&route==='/api/games/joined'){const a=await requireUser(req);return json(res,200,{ids:(await getDb().many('SELECT game_id FROM playcircuit.game_joins WHERE user_id=$1',a.id)).map(x=>x.game_id)})}
   if(method==='POST'&&route==='/api/games/toggle'){
    const a=await requireUser(req),input=await body(req),game=games.find(g=>g.id===input.id);if(!game)fail(404,'Game unavailable.');
    const joined=await getDb().tx(async t=>{
     await t.exec('INSERT INTO playcircuit.game_locks(game_id) VALUES ($1) ON CONFLICT DO NOTHING',game.id);await t.one('SELECT game_id FROM playcircuit.game_locks WHERE game_id=$1 FOR UPDATE',game.id);
     if(await t.one('SELECT 1 FROM playcircuit.game_joins WHERE game_id=$1 AND user_id=$2',game.id,a.id)){await t.exec('DELETE FROM playcircuit.game_joins WHERE game_id=$1 AND user_id=$2',game.id,a.id);return false}
     if(Number((await t.one('SELECT count(*) AS n FROM playcircuit.game_joins WHERE game_id=$1',game.id)).n)>=game.spots)fail(409,'This game is full.');
     await t.exec('INSERT INTO playcircuit.game_joins(game_id,user_id) VALUES ($1,$2)',game.id,a.id);return true;
    });return json(res,200,{joined});
   }
   fail(404,'Not found.');
  }catch(e){
   if(e instanceof HttpError)return json(res,e.status,{error:e.message});
   // Do not log SQL parameters, OTPs, credential strings or customer details.
   console.error('PlayCircuit request failed:',String(e?.code||e?.name||'ERROR').slice(0,80));
   if(e?.code==='42P01'||e?.code==='3F000')return json(res,503,{error:'Database schema is not initialized. Run supabase/schema.sql in Supabase SQL Editor.'});
   return json(res,500,{error:'Server request failed. Check the deployment environment and database connection.'});
  }
 };
}
