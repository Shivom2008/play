'use strict';
(function(){
 const $=s=>document.querySelector(s),page=$('#authPage'),loginForm=$('#loginForm'),signupForm=$('#signupForm'),otpForm=$('#otpForm');
 let account=null,configuration=null,challenge=null,timer=null,requestVersion=0;
 function apiUrl(path){const p=new URL(path,location.origin),q=new URLSearchParams(p.search);q.set('route',p.pathname);return '/api/pc?'+q.toString()}
 async function api(path,options={}){
   let r;try{r=await fetch(apiUrl(path),{method:options.method||'GET',credentials:'same-origin',headers:options.body?{'Content-Type':'application/json'}:undefined,body:options.body?JSON.stringify(options.body):undefined})}catch{throw new Error('Cannot connect to PlayCircuit. Start the application server and retry.')}
   let data;try{data=await r.json()}catch{throw new Error('The app server is unavailable. Open PlayCircuit through the server URL.')}
   if(!r.ok)throw new Error(data.error||'Could not complete your request.');return data;
 }
 function error(id,message=''){const el=$(id);el.textContent=message;el.hidden=!message}
 function stopTimer(){if(timer!==null){clearInterval(timer);timer=null}}
 function clearVerification(){stopTimer();challenge=null;otpForm.reset();otpForm.hidden=true;error('#otpError');error('#otpFeedback')}
 function route(){requestVersion++;clearVerification();const signup=location.hash==='#signup',show=signup||location.hash==='#login';page.hidden=!show;document.body.classList.toggle('auth-mode',show);if(!show){document.title='PlayCircuit | Find Your Game';return}
  document.title=(signup?'Sign up':'Log in')+' | PlayCircuit';loginForm.hidden=signup;signupForm.hidden=!signup;$('.auth-mode-tabs').hidden=false;$('#authSwitch').hidden=false;
  $('#loginTab').classList.toggle('active',!signup);$('#signupTab').classList.toggle('active',signup);
  $('#loginTab').setAttribute('aria-current',signup?'false':'page');$('#signupTab').setAttribute('aria-current',signup?'page':'false');
  $('#authHeading').textContent=signup?'Join the game.':'Welcome back.';$('#authSubtitle').textContent=signup?'Create an account and verify your email.':'Enter your username or email and password.';
  $('#authSwitch').innerHTML=signup?'Already registered? <a href="#login">Log in</a>':'New to PlayCircuit? <a href="#signup">Create an account</a>';
  error('#loginError');error('#signupError');if(configuration&&!configuration.emailEnabled)error('#authAvailability','Email verification is currently unavailable. The site owner must connect the email service.');else error('#authAvailability');window.scrollTo(0,0);
 }
 function countdown(){if(!challenge)return;const s=Math.max(0,Math.ceil((challenge.expiresAt-Date.now())/1000)),wait=Math.max(0,Math.ceil((challenge.resendAt-Date.now())/1000));$('#otpExpiry').textContent=s?'Expires in '+Math.floor(s/60)+':'+String(s%60).padStart(2,'0'):'Code expired';$('#resendOtp').disabled=wait>0;$('#resendOtp').textContent=wait?'Resend in '+wait+'s':'Resend code';$('#otpSubmit').disabled=!s}
 function showOTP(result){challenge=result;loginForm.hidden=true;signupForm.hidden=true;otpForm.hidden=false;$('.auth-mode-tabs').hidden=true;$('#authSwitch').hidden=true;$('#authHeading').textContent='Verify your email.';$('#authSubtitle').textContent='Enter the six-digit code sent to your registered email address.';$('#otpDestination').textContent='Code requested for '+result.email+'. Check your inbox and spam folder.';$('#otpCode').value='';error('#otpError');error('#otpFeedback');stopTimer();countdown();timer=setInterval(countdown,1000);$('#otpCode').focus()}
 function success(result){account=result.account;clearVerification();loginForm.reset();signupForm.reset();if(new URLSearchParams(location.search).get('next')==='admin'){location.assign('/admin');return}location.hash='#home';route();window.dispatchEvent(new CustomEvent('pc-auth-change',{detail:{account}}))}
 async function run(button,err,work,onSuccess){if(button.disabled)return;error(err);const label=button.textContent,version=requestVersion;button.disabled=true;button.textContent='Please wait…';try{const result=await work();if(version===requestVersion&&page.hidden===false)onSuccess(result)}catch(e){if(version===requestVersion)error(err,e.message)}finally{button.disabled=false;button.textContent=label;if(challenge)countdown()}}
 loginForm.addEventListener('submit',e=>{e.preventDefault();run($('#loginSubmit'),'#loginError',()=>api('/auth/login',{method:'POST',body:{identifier:$('#loginId').value,password:$('#loginPassword').value,remember:$('#rememberMe').checked}}),r=>{$('#loginPassword').value='';showOTP(r)})});
 signupForm.addEventListener('submit',e=>{e.preventDefault();run($('#signupSubmit'),'#signupError',()=>api('/auth/signup',{method:'POST',body:{name:$('#signupName').value,username:$('#signupId').value,email:$('#signupEmail').value,password:$('#signupPassword').value,confirmPassword:$('#signupConfirm').value}}),r=>{$('#signupPassword').value='';$('#signupConfirm').value='';showOTP(r)})});
 otpForm.addEventListener('submit',e=>{e.preventDefault();if(!challenge)return;run($('#otpSubmit'),'#otpError',()=>api('/auth/verify',{method:'POST',body:{challengeId:challenge.challengeId,code:$('#otpCode').value}}),success)});
 $('#resendOtp').addEventListener('click',()=>{if(!challenge)return;run($('#resendOtp'),'#otpError',()=>api('/auth/resend',{method:'POST',body:{challengeId:challenge.challengeId}}),r=>{showOTP(r);error('#otpFeedback','Another verification email has been requested.')})});
 $('#otpBack').addEventListener('click',route);
 page.addEventListener('click',e=>{const b=e.target.closest('[data-password]');if(!b)return;const input=document.getElementById(b.dataset.password);input.type=input.type==='password'?'text':'password';b.textContent=input.type==='text'?'Hide':'Show';b.setAttribute('aria-label',b.textContent+' password')});
 const ready=Promise.allSettled([api('/session'),api('/catalog')]).then(([session,catalog])=>{if(session.status==='fulfilled')account=session.value.account;if(catalog.status==='fulfilled')configuration=catalog.value;if(!configuration&&location.hash.match(/^#(?:login|signup)$/))error('#authAvailability','Start the PlayCircuit application server to use email verification.');else if(configuration&&!configuration.emailEnabled&&!page.hidden)error('#authAvailability','Email verification is unavailable until Brevo is configured.');return {account,configuration}});
 window.PCAuth=Object.freeze({api,ready,current:()=>account,async logout(){await api('/auth/logout',{method:'POST',body:{}});account=null;window.dispatchEvent(new CustomEvent('pc-auth-change',{detail:{account:null}}))}});
 window.addEventListener('hashchange',route);route();
})();
