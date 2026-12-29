// First-run reviewer onboarding. Installation status is local to this device/browser.
window.FSInstall=(()=>{
 const key='fracturescore.install.v1:'+FSAuth.base.pathname;
 let dismissed=false;
 const read=()=>{try{return dismissed||localStorage.getItem(key)==='yes'}catch{return dismissed}};
 const standalone=()=>!!(navigator.standalone||window.matchMedia('(display-mode: standalone)').matches||window.matchMedia('(display-mode: fullscreen)').matches);
 const markDone=()=>{dismissed=true;try{localStorage.setItem(key,'yes')}catch{}};
 const reviewerRoute=()=>new URLSearchParams(location.search).has('reviewer')||standalone();
 function shouldShow(){
  if(!reviewerRoute()||FSAuth.resetMode()||FSAuth.hasSession())return false;
  if(standalone()){markDone();return false}
  return !read()&&(!!FSAuth.invite()||new URLSearchParams(location.search).has('welcome'));
 }
 let prompt=null,device=/Android/i.test(navigator.userAgent)?'android':'iphone';
 let refresh=()=>{};
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();prompt=e;refresh()});
 window.addEventListener('appinstalled',()=>{prompt=null;markDone();refresh()});
 // No offline or data cache. The worker scope is only this project.
 if('serviceWorker'in navigator&&reviewerRoute())navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>{});
 const icon='<img class="install-icon" src="./icons/icon-192.png" alt="">';
 const share='<span class="install-share" aria-hidden="true">↑</span>';
 const dots='<span class="install-dots" aria-hidden="true">⋮</span>';
 function phone(screen,kind){
  return '<div class="install-art '+kind+' '+device+'" aria-hidden="true"><div class="install-phone"><div class="install-notch"></div><div class="install-status">9:41 <span>◉ ▰</span></div>'+screen+'<div class="install-home-line"></div></div></div>';
 }
 const web='<div class="install-web">'+icon+'<strong>FractureScore</strong><span>Research workspace</span><div class="install-web-line"></div><div class="install-web-line short"></div></div>';
 function steps(){
  const ios=device==='iphone';
  const toolbar='<div class="install-toolbar">'+(ios?'<span>‹</span><span>›</span><span class="install-point">'+share+'</span><span>▢</span>':'<span>⌂</span><span class="install-address">FractureScore</span><span class="install-point">'+dots+'</span>')+'</div>';
  const menu=ios?'<div class="install-sheet"><div class="install-sheet-handle"></div><div class="install-menu-row">Copy link <span>▢</span></div><div class="install-menu-row target">Add to Home Screen <span>＋</span></div><div class="install-menu-row">Add Bookmark <span>☆</span></div></div>':'<div class="install-sheet android-menu"><div class="install-menu-row">New tab</div><div class="install-menu-row">Share</div><div class="install-menu-row target">Install / Add to Home screen <span>＋</span></div></div>';
  const confirm=ios?'<div class="install-sheet install-confirm"><div class="install-confirm-top"><span>Cancel</span><b class="target">Add</b></div>'+icon+'<strong>FractureScore</strong><div class="install-menu-row">Open as Web App <span class="install-toggle"></span></div></div>':'<div class="install-sheet install-confirm">'+icon+'<strong>Install FractureScore?</strong><div class="install-confirm-top"><span>Cancel</span><b class="target">Install</b></div></div>';
  const homescreen='<div class="install-mobile-home"><div class="install-app-grid">'+Array.from({length:11},(_,i)=>'<span class="install-fake-app tone-'+i%4+'"></span>').join('')+'<div class="install-app-target">'+icon+'<small>FractureScore</small></div></div></div>';
  return [
   ['Open in '+(ios?'Safari':'Chrome'),ios?'If this link opened inside a messaging app, use its menu to open it in Safari. Tap Share (or the page menu, then Share).':'Open this link in Chrome, then tap the three-dot menu near the address bar.',phone(web+toolbar,'tap-toolbar')],
   [ios?'Add to Home Screen':'Install the app',ios?'Scroll down in the share sheet and tap Add to Home Screen.':'Select Install app or Add to Home screen, then follow the prompt.',phone(web+menu,'tap-menu')],
   ['Confirm installation',ios?'If offered, turn on Open as Web App, then tap Add.':'Tap Install (or Add) to confirm.',phone(web+confirm,'tap-confirm')],
   ['Open FractureScore', 'Find the new icon on your Home Screen. Tap it to open the app and sign in.',phone(homescreen,'tap-launch')]
  ];
 }
 function show(container,onContinue){
  const code=FSAuth.invite();
  const continueNow=()=>{markDone();refresh=()=>{};onContinue()};
  function render(){
   container.innerHTML='<main class="install-shell">'+
    '<div class="install-top">'+icon+'<span>FractureScore</span></div>'+
    '<section class="install-title"><h1>Get started</h1><p>Add FractureScore to your Home Screen for quick access to your radiograph assessments.</p></section>'+
    '<div class="install-device" role="group" aria-label="Choose your device"><button id="device-iphone" aria-pressed="'+(device==='iphone')+'" class="'+(device==='iphone'?'active':'')+'">iPhone</button><button id="device-android" aria-pressed="'+(device==='android')+'" class="'+(device==='android'?'active':'')+'">Android</button></div>'+
    (code?'<section class="panel install-invite"><h2>Before you install</h2><p class="muted">Copy your private invitation code. If the installed app asks for it, paste it after sign-in.</p><div class="linkrow"><input id="install-code" readonly aria-label="Invitation code"><button id="install-copy">Copy code</button></div></section>':'')+
    (device==='android'&&prompt?'<button class="primary big" id="install-native">Install FractureScore</button>':'')+
    '<div class="install-steps">'+steps().map(([title,description,art],i)=>'<section class="panel install-step"><div class="install-step-title"><span class="install-number">'+(i+1)+'</span><div><h2>'+title+'</h2><p class="muted">'+description+'</p></div></div>'+art+'</section>').join('')+'</div>'+
    '<section class="install-bottom"><button class="primary big" id="install-finish">Continue to sign in</button><p class="muted smalltext">Already installed, or prefer to use your browser? Continue here. These instructions won’t appear again on this device.</p></section></main>';
   if(code){const input=container.querySelector('#install-code');input.value=code;container.querySelector('#install-copy').onclick=async()=>{try{await navigator.clipboard.writeText(code);container.querySelector('#install-copy').textContent='Copied'}catch{input.focus();input.select();container.querySelector('#install-copy').textContent='Select & copy'}}}
   for(const d of ['iphone','android'])container.querySelector('#device-'+d).onclick=()=>{device=d;render()};
   container.querySelector('#install-finish').onclick=continueNow;
   const native=container.querySelector('#install-native');if(native)native.onclick=async()=>{const p=prompt;if(!p)return;native.disabled=true;try{await p.prompt();const result=await p.userChoice;if(result?.outcome==='accepted')markDone()}catch{}finally{prompt=null;render()}};
  }
  refresh=render;render();
 }
 return {shouldShow,standalone,reviewerRoute,markDone,show};
})();
