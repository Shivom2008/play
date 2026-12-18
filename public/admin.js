'use strict';
const $=selector=>document.querySelector(selector);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>'₹'+Number(n).toLocaleString('en-IN',{maximumFractionDigits:2});
const date=s=>new Date(s+'T12:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
const statuses={requested:'Awaiting approval',confirmed_offline:'Confirmed · pay at venue',paid:'Online paid',pending:'Payment pending',refund_pending:'Refund review',review:'Payment review',creating:'Processing',cancelled:'Cancelled',expired:'Expired'};
let currentPage=1,rows=[],pageCount=1,activeAction=null,requestVersion=0,toastTimer;
function apiUrl(route){const p=new URL(route,location.origin),q=new URLSearchParams(p.search);q.set('route',p.pathname);return '/api/pc?'+q.toString()}
async function api(route,options={}){
 const response=await fetch(apiUrl(route),{method:options.method||'GET',credentials:'same-origin',headers:options.body?{'Content-Type':'application/json'}:undefined,body:options.body?JSON.stringify(options.body):undefined,cache:'no-store'});
 let data;try{data=await response.json()}catch{data={error:'The application server could not respond.'}}
 if(!response.ok){const error=new Error(data.error||'Request failed.');error.status=response.status;throw error}return data;
}
function access(title,message,login=true){
 $('#dashboard').hidden=true;$('#access').hidden=false;$('#accessTitle').textContent=title;$('#accessMessage').textContent=message;$('#signIn').hidden=!login;$('#adminIdentity').hidden=true;$('#logoutBtn').hidden=true;
}
function alert(message=''){$('#error').textContent=message;$('#error').hidden=!message}
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,3500)}
function row(b){
 const canApprove=b.status==='requested',canCancel=['requested','confirmed_offline'].includes(b.status),label=statuses[b.status]||b.status;
 return '<tr><td><strong>'+esc(b.customer.name)+'</strong><small>'+esc(b.customer.email)+'</small><small title="'+esc(b.id)+'">#'+esc(b.id.slice(0,12).toUpperCase())+'</small></td><td><strong>'+esc(b.venue)+'</strong><small>'+esc(b.sport)+' · '+esc(b.city)+'</small></td><td><strong>'+esc(date(b.date))+'</strong><div class="slots">'+b.slots.map(s=>'<span>'+esc(s)+'</span>').join('')+'</div></td><td><strong>'+money(b.price)+'</strong><small>'+(b.priceConfirmed?'Confirmed rate':'Indicative only')+'</small><small>'+(b.status==='paid'?'Payment received':b.bookingMethod==='online'?'Online payment':'No online payment')+'</small></td><td><span class="status '+esc(b.status)+'">'+esc(label)+'</span></td><td><div class="actions">'+(canApprove?'<button class="primary" data-approve="'+esc(b.id)+'">Approve</button>':'')+(canCancel?'<button class="secondary" data-cancel="'+esc(b.id)+'">'+(canApprove?'Reject':'Cancel')+'</button>':'')+(!canApprove&&!canCancel?'<span class="muted">—</span>':'')+'</div></td></tr>';
}
async function load(){
 const v=++requestVersion;alert();$('#refreshBtn').disabled=true;$('#resultCount').textContent='Loading…';
 try{
  const params=new URLSearchParams({page:String(currentPage),q:$('#search').value.trim(),status:$('#status').value});
  const r=await api('/admin/bookings?'+params);if(v!==requestVersion)return;
  pageCount=Math.max(1,Math.ceil(r.total/r.pageSize));if(currentPage>pageCount){currentPage=pageCount;return load()}
  rows=r.bookings;const c=r.counts||{};$('#statRequested').textContent=c.requested||0;$('#statConfirmed').textContent=c.confirmed_offline||0;$('#statPaid').textContent=c.paid||0;$('#statAll').textContent=Object.values(c).reduce((sum,n)=>sum+n,0);
  $('#modeStrip').textContent=(r.offlineBookingEnabled?'Offline booking requests enabled.':'Offline booking requests paused.')+' '+(r.onlinePaymentsEnabled?'Online gateway connected.':'Online gateway awaiting activation — no online money collected.');
  $('#bookingRows').innerHTML=rows.length?rows.map(row).join(''):'<tr><td colspan="6" class="empty-row">No bookings match your search.</td></tr>';
  $('#resultCount').textContent=r.total+' booking'+(r.total===1?'':'s');$('#pageLabel').textContent='Page '+currentPage+' of '+pageCount;$('#prev').disabled=currentPage<=1;$('#next').disabled=currentPage>=pageCount;
 }catch(e){if(v!==requestVersion)return;$('#resultCount').textContent='Could not load bookings';if(e.status===401||e.status===403)access('Access restricted',e.message);else alert(e.message)}finally{if(v===requestVersion)$('#refreshBtn').disabled=false}
}
function action(b,type){
 activeAction={id:b.id,type,slots:b.slots.length};$('#actionTitle').textContent=type==='approve'?'Confirm reservation':b.status==='requested'?'Reject request':'Cancel reservation';$('#actionSummary').textContent=b.customer.name+' · '+b.venue+' · '+date(b.date)+' · '+b.slots.join(', ');$('#actionForm').reset();$('#actionError').hidden=true;$('#approveFields').hidden=type!=='approve';$('#cancelConfirmWrap').hidden=type!=='cancel'||b.status!=='confirmed_offline';$('#hourlyPrice').required=type==='approve';$('#operatorConfirm').required=type==='approve';$('#customerConfirm').required=type==='approve';$('#cancelConfirm').required=!$('#cancelConfirmWrap').hidden;
 const price=Math.round(b.price/b.slots.length);
 $('#hourlyPrice').value=price;$('#approveTotal').textContent='Total at venue: '+money(price*b.slots.length);
 $('#actionNotice').textContent=type==='approve'?'Contact the venue and customer before approving. No online payment is collected.':'The reservation or request will be removed from the customer’s active bookings. No online charge or refund applies.';
 $('#submitAction').textContent=type==='approve'?'Approve booking':b.status==='requested'?'Reject request':'Cancel booking';$('#submitAction').classList.toggle('danger',type==='cancel');$('#actionDialog').showModal();
}
$('#hourlyPrice').oninput=()=>{if(activeAction)$('#approveTotal').textContent='Total at venue: '+money(Number($('#hourlyPrice').value)*activeAction.slots)};
$('#bookingRows').onclick=e=>{const btn=e.target.closest('[data-approve],[data-cancel]');if(!btn)return;const b=rows.find(x=>x.id===(btn.dataset.approve||btn.dataset.cancel));if(b)action(b,btn.dataset.approve?'approve':'cancel')};
$('#actionForm').onsubmit=async e=>{e.preventDefault();if(!activeAction)return;const act=activeAction,btn=$('#submitAction');const payload={id:act.id,action:act.type,venueConfirmed:act.type==='approve'?$('#operatorConfirm').checked:$('#cancelConfirm').checked,customerAgreed:$('#customerConfirm').checked,hourlyPrice:Number($('#hourlyPrice').value)};btn.disabled=true;$('#actionError').hidden=true;try{await api('/admin/bookings/action',{method:'POST',body:payload});$('#actionDialog').close();toast(act.type==='approve'?'Reservation confirmed.':'Booking removed from active reservations.');await load()}catch(e){$('#actionError').textContent=e.message;$('#actionError').hidden=false}finally{btn.disabled=false}};
$('#closeAction').onclick=$('#backAction').onclick=()=>$('#actionDialog').close();
$('#filters').onsubmit=e=>{e.preventDefault();currentPage=1;load()};$('#status').onchange=()=>{currentPage=1;load()};$('#refreshBtn').onclick=load;
$('#prev').onclick=()=>{if(currentPage>1){currentPage--;load()}};$('#next').onclick=()=>{if(currentPage<pageCount){currentPage++;load()}};
document.querySelectorAll('[data-filter]').forEach(btn=>btn.onclick=()=>{$('#status').value=btn.dataset.filter;$('#search').value='';currentPage=1;load()});
$('#logoutBtn').onclick=async()=>{try{await api('/auth/logout',{method:'POST',body:{}});rows=[];$('#bookingRows').innerHTML='';access('Signed out','Sign in again to manage bookings.')}catch(e){alert(e.message)}};
(async()=>{try{const r=await api('/session');if(!r.account)return access('Admin sign-in required','Use your authorized PlayCircuit account and email OTP.');if(!r.account.isAdmin)return access('Access restricted','This account is not authorized. Sign in with the email configured in ADMIN_EMAILS.');$('#access').hidden=true;$('#dashboard').hidden=false;$('#adminIdentity').textContent=r.account.email;$('#adminIdentity').hidden=false;$('#logoutBtn').hidden=false;await load()}catch(e){access('Unable to connect',e.message)}})();
