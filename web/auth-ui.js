// What each refusal means, in the words of the form the user is looking at.
export const authMessages={
 password_too_short:'The password needs at least 12 characters.',
 password_too_long:'The password can have at most 1024 characters.',
 password_required:'Enter a password.',
 password_confirmation_mismatch:'Passwords do not match.',
 username_required:'Enter a username.',
 invalid_username:'The username can have at most 100 characters and no line breaks.',
 current_password_required:'Enter your current password.',
 current_password_incorrect:'The current password is not correct.',
 recovery_token_required:'Enter the recovery code.',
 recovery_token_invalid:'The recovery code is not valid or has expired. Create a new one.',
 recovery_unavailable:'A recovery code cannot be created on this installation.',
 recovery_rate_limited:'Wait a minute before asking for another recovery code.',
 login_rate_limited:'Too many attempts. Wait 15 minutes, then try again.',
 authentication_busy:'Magarr is checking another sign-in. Try again in a moment.',
 login_already_configured:'A login already exists. Reload the page and sign in.',
 login_settings_changed:'The login was changed in another window. Reload the page.',
 local_setup_required:'Open Magarr on the computer it runs on to create the first account, or sign in with the API key.',
 invalid_origin:'Sign-in was refused for this address. Open Magarr at the address it is set up for.',
 cross_site_request:'Sign-in was refused for this address. Open Magarr at the address it is set up for.',
 body_too_large:'An entry is too long.',
 invalid_json:'Magarr could not read the form. Reload the page and try again.'
};
export function authErrorMessage(status,code,route=''){
 if(Object.hasOwn(authMessages,code))return authMessages[code];
 if(status===401)return route==='login'?'The username or password is not correct.':'The username, password or recovery code was not accepted.';
 if(status===429)return 'Too many attempts. Wait before trying again.';
 if(status===403)return authMessages.local_setup_required;
 if(status>=500)return 'Magarr could not complete the request. Try again.';
 return 'Could not complete sign-in. Check your entries and try again.';
}
// Checked before sending. Empty fields are stopped by the form itself (required).
export function accountEntryProblem(data){
 if(data.passwordConfirmation===undefined)return '';
 if(!data.password)return authMessages.password_required;
 if(data.password.length<12)return authMessages.password_too_short;
 if(data.password.length>1024)return authMessages.password_too_long;
 if(data.password!==data.passwordConfirmation)return authMessages.password_confirmation_mismatch;
 return '';
}
export function bindAuthentication({document,base='',fetcher=fetch,onAuthenticated,onAttempt=()=>{}}){
 const by=id=>document.getElementById(id),message=by('auth-message');let options={},submitting=false;
 const request=async(route,data)=>{let r;try{r=await fetcher(base+'/api/v1/auth/'+route,{method:data?'POST':'GET',credentials:'same-origin',headers:{'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});}catch{throw Error('Magarr did not answer. Check that it is running, then try again.');}let body={};try{body=await r.json();}catch{}if(!r.ok)throw Error(authErrorMessage(r.status,body.error,route));return body;};
 const mode=recovery=>{
  by('account-recovery').hidden=!recovery;
  by('password-login-form').hidden=recovery||!options.passwordEnabled;
  by('account-setup-form').hidden=recovery||!options.setupRequired;
  by('auth-heading').textContent=recovery?'Reset password':options.setupRequired?'Create your Magarr login':'Sign in';
  by('auth-description').textContent=recovery||options.setupRequired?'':'This browser stays signed in for '+(options.sessionDays||30)+' days.';
  by('auth-description').hidden=!by('auth-description').textContent;
  by('token-login-details').open=false;
 };
 async function load(){try{options=await request('options');mode(false);return options;}catch(e){message.textContent=e.message;}}
 const submit=(id,route,values)=>{by(id).onsubmit=async e=>{e.preventDefault();if(submitting)return;onAttempt();const button=e.currentTarget.querySelector('button[type=submit]'),data=values();const problem=accountEntryProblem(data);if(problem){message.textContent=problem;return;}submitting=true;button.disabled=true;message.textContent='';try{await request(route,data);for(const field of by(id).querySelectorAll('input[type=password]'))field.value='';await load();await onAuthenticated();}catch(error){message.textContent=error.message;}finally{submitting=false;button.disabled=false;}};};
 submit('password-login-form','login',()=>({username:by('login-username').value,password:by('login-password').value}));
 submit('account-setup-form','setup',()=>({username:by('setup-username').value,password:by('setup-password').value,passwordConfirmation:by('setup-confirm').value}));
 submit('recovery-form','recovery/complete',()=>({token:by('recovery-code').value.trim(),username:by('recovery-username').value,password:by('recovery-password').value,passwordConfirmation:by('recovery-confirm').value}));
 by('forgot-password').onclick=()=>{message.textContent='';mode(true);};by('cancel-recovery').onclick=()=>{message.textContent='';mode(false);};
 by('request-recovery').onclick=async()=>{const button=by('request-recovery');button.disabled=true;try{const result=await request('recovery/request',{});by('recovery-guidance').textContent='On the computer that runs Magarr, open '+result.recoveryFile+' in the Magarr folder and enter its token below. It expires in 15 minutes and works once.';}catch(e){message.textContent=e.message;}finally{button.disabled=false;}};
 return {load};
}
