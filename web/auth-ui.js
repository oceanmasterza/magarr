export function bindAuthentication({document,base='',fetcher=fetch,onAuthenticated,onAttempt=()=>{}}){
 const by=id=>document.getElementById(id),message=by('auth-message');let options={},submitting=false;
 const request=async(route,data)=>{let r;try{r=await fetcher(base+'/api/v1/auth/'+route,{method:data?'POST':'GET',credentials:'same-origin',headers:{'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});}catch{throw Error('Magarr did not answer. Check that it is running, then try again.');}let body={};try{body=await r.json();}catch{}if(!r.ok)throw Error(r.status===429?'Too many attempts. Wait before trying again.':r.status===403?'Open Magarr on this PC to create the first account, or sign in with your existing API key.':r.status===401?'The username, password or recovery code was not accepted.':body.error==='password_confirmation_mismatch'?'Passwords do not match.':'Could not complete sign-in. Check your entries and try again.');return body;};
 const mode=recovery=>{
  by('account-recovery').hidden=!recovery;
  by('password-login-form').hidden=recovery||!options.passwordEnabled;
  by('account-setup-form').hidden=recovery||!options.setupRequired;
  by('auth-heading').textContent=recovery?'Reset password':options.setupRequired?'Create your Magarr login':'Sign in';
  by('auth-description').textContent=recovery?'Use a one-time recovery code from the computer running Magarr.':
   options.setupRequired?'Choose a username and password for this Magarr installation. This is not your Windows login.':
   'Use the account you created in Magarr. Not your Windows login. This browser stays signed in for 30 days.';
  by('token-login-details').open=false;
 };
 async function load(){try{options=await request('options');mode(false);return options;}catch(e){message.textContent=e.message;}}
 const submit=(id,route,values)=>{by(id).onsubmit=async e=>{e.preventDefault();if(submitting)return;onAttempt();const button=e.currentTarget.querySelector('button[type=submit]'),data=values();if(data.passwordConfirmation!==undefined&&data.password!==data.passwordConfirmation){message.textContent='Passwords do not match.';return;}submitting=true;button.disabled=true;message.textContent='';try{await request(route,data);for(const field of by(id).querySelectorAll('input[type=password]'))field.value='';await load();await onAuthenticated();}catch(error){message.textContent=error.message;}finally{submitting=false;button.disabled=false;}};};
 submit('password-login-form','login',()=>({username:by('login-username').value,password:by('login-password').value}));
 submit('account-setup-form','setup',()=>({username:by('setup-username').value,password:by('setup-password').value,passwordConfirmation:by('setup-confirm').value}));
 submit('recovery-form','recovery/complete',()=>({token:by('recovery-code').value.trim(),username:by('recovery-username').value,password:by('recovery-password').value,passwordConfirmation:by('recovery-confirm').value}));
 by('forgot-password').onclick=()=>{message.textContent='';mode(true);};by('cancel-recovery').onclick=()=>{message.textContent='';mode(false);};
 by('request-recovery').onclick=async()=>{const button=by('request-recovery');button.disabled=true;try{const result=await request('recovery/request',{});by('recovery-guidance').textContent='On the Magarr PC, open '+result.recoveryFile+' and enter its token below. It expires in 15 minutes and can be used once.';}catch(e){message.textContent=e.message;}finally{button.disabled=false;}};
 return {load};
}
