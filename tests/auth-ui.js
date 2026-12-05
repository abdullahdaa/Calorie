// Google sign-in UI check (header button, avatar, every failure message). Run: TW_CSS=/path/to/tailwind.css node tests/auth-ui.js  (TW_CSS built as in tests/run-tests.js header)
const http=require('http'),fs=require('fs'),path=require('path');
const {chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'..');const TW=process.env.TW_CSS&&fs.existsSync(process.env.TW_CSS)?fs.readFileSync(process.env.TW_CSS,'utf8'):'';
const srv=http.createServer((q,s)=>{const p=decodeURIComponent(q.url.split('?')[0]);const f=path.join(ROOT,p==='/'?'index.html':p);
 if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){s.writeHead(404);return s.end('nf');}
 s.writeHead(200,{'Content-Type':p.endsWith('.png')?'image/png':p.endsWith('.json')?'application/json':p.endsWith('.js')?'text/javascript':'text/html; charset=utf-8'});fs.createReadStream(f).pipe(s);});
let pass=0,fail=0;const t=(n,c,x='')=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+n+(x?'  — '+x:''));};
(async()=>{
 await new Promise(r=>srv.listen(0,r));const BASE='http://localhost:'+srv.address().port;
 const b=await chromium.launch();
 async function mk({me,cfg,gsi,post,w}){
  const ctx=await b.newContext({viewport:{width:w||390,height:800},locale:'ar'});const pg=await ctx.newPage();const errs=[];
  pg.on('console',m=>{if(m.type()==='error'&&m.text().includes('[su3rah-auth]'))errs.push(m.text());});
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr|unpkg/,r=>r.fulfill({contentType:'text/css',body:''}));
  await ctx.route(/cdn\.tailwindcss\.com/,r=>r.fulfill({contentType:'text/javascript',body:"window.tailwind={};(function(){var s=document.createElement('style');s.textContent="+JSON.stringify(TW)+";document.head.appendChild(s);})();"}));
  await ctx.route('**/api/me',r=>me?r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(me)}):r.fulfill({status:401,contentType:'application/json',body:'{"error":"unauthorized"}'}));
  await ctx.route('**/api/config',r=>cfg==='net'?r.abort():r.fulfill({status:cfg==='500'?500:200,contentType:'application/json',body:JSON.stringify({googleClientId:cfg==='empty'?'':'cid.apps.googleusercontent.com'})}));
  await ctx.route('**/accounts.google.com/gsi/client',r=>gsi==='block'?r.abort():r.fulfill({contentType:'text/javascript',body:gsi==='broken-render'?"window.google={accounts:{id:{initialize(){},renderButton(){throw new Error('boom')},disableAutoSelect(){}}}};":"window.google={accounts:{id:{initialize(o){window.__cb=o.callback},renderButton(w){w.innerHTML='<button id=fakeg>G</button>'},disableAutoSelect(){}}}};"}));
  await ctx.route('**/api/auth/google',r=>post==='500'?r.fulfill({status:500,contentType:'application/json',body:'{"error":"server_not_configured"}'}):post==='401'?r.fulfill({status:401,contentType:'application/json',body:'{"error":"invalid_token"}'}):r.fulfill({status:200,contentType:'application/json',body:'{"sub":"1"}'}));
  await ctx.addInitScript(()=>{try{localStorage.setItem('su3rah_username',JSON.stringify('سالم'));localStorage.setItem('su3rah_intro_v2','1')}catch(_){}}); // a saved name: the first-run name prompt would otherwise cover the header
  await pg.goto(BASE+'/');await pg.waitForTimeout(1500);return {pg,errs,ctx};
 }
 // 1 signed out: header button visible, top-LEFT
 let {pg,errs,ctx}=await mk({});
 const bb=await pg.locator('#hdr-signin').boundingBox();const vw=390;
 t('signed-out: header button visible',await pg.locator('#hdr-signin').isVisible());
 t('button label (aria) + visible text',(await pg.locator('#hdr-signin').getAttribute('aria-label'))==='تسجيل الدخول بجوجل'&&(await pg.locator('#hdr-signin').innerText()).includes('بجوجل'));
 t('button is on the left half of the header',bb&&bb.x+bb.width/2<vw/2,JSON.stringify(bb));
 t('avatar hidden',!(await pg.locator('#hdr-avatar').isVisible()));
 t('Settings account row kept',(await pg.locator('#account-out').count())===1);
 await pg.screenshot({path:''+(process.env.SHOTS||'/tmp')+'/signed-out.png'});
 // 2 happy path via popup
 await pg.click('#hdr-signin');await pg.waitForSelector('#fakeg',{timeout:5000});t('modal opens + google button rendered',true);
 // simulate callback -> POST ok, but /api/me still 401  => cookie failure
 await pg.evaluate(()=>window.__cb({credential:'abc'}));await pg.waitForTimeout(600);
 t('cookie failure: Arabic msg in modal',/الكوك/.test(await pg.locator('#signin-status').innerText()));
 t('cookie failure: console.error [su3rah-auth] cookie',errs.some(e=>/cookie/.test(e)),errs.slice(-1)[0]);
 await pg.evaluate(()=>window.__cb({}));await pg.waitForTimeout(300);
 t('callback failure message',/[\u0600-\u06FF]/.test(await pg.locator('#signin-status').innerText()));
 t('callback failure console.error',errs.some(e=>/callback/.test(e)));
 await ctx.close();
 // layout at several widths: nothing off-screen, no overlap between header items
 for(const w of [320,360,390,430,768,1280]){
  const m=await mk({w});
  const r=await m.pg.evaluate(()=>{const ids=['.brand','#btn-sound-toggle','button[aria-label="بطاقة الستوري"]','#hdr-signin'];const rects=ids.map(q=>{const e=document.querySelector(q);const r=e.getBoundingClientRect();return {q,l:Math.round(r.left),r:Math.round(r.right),vis:!!e.offsetParent}});
   const bs=document.querySelector('#hdr-signin').getBoundingClientRect(), br=document.querySelector('.brand').getBoundingClientRect(), nm=document.getElementById('brand-name').getBoundingClientRect();
   return {rects,overflowX:document.documentElement.scrollWidth-innerWidth,signL:bs.left,signR:bs.right,nameFull:nm.width>20,brandOverlap:br.left<bs.right&&br.right>bs.left&&false,brandR:Math.round(br.right),vw:innerWidth,gap:Math.round(document.getElementById('desktop-nav').getBoundingClientRect().width)};});
  const hb=await m.pg.evaluate(()=>{const a=document.querySelector('#hdr-signin').getBoundingClientRect();const o=[...document.querySelectorAll('.brand-name,.brand-logo,#btn-sound-toggle,button[aria-label="بطاقة الستوري"],#desktop-nav')].filter(e=>e.offsetParent).map(e=>e.getBoundingClientRect()).filter(r=>r.width&&r.left<a.right-0.5&&r.right>a.left+0.5);return o.length});
  t('width '+w+': button fully on-screen',r.signL>=0&&r.signR<=r.vw,'L='+Math.round(r.signL)+' R='+Math.round(r.signR));
  t('width '+w+': no overlap with brand/sound/story/nav',hb===0,'overlaps='+hb);
  t('width '+w+': no horizontal page overflow',r.overflowX<=0,'ox='+r.overflowX);
  if(w===390||w===1280)await m.pg.screenshot({path:''+(process.env.SHOTS||'/tmp')+'/hdr-'+w+'.png',clip:{x:0,y:0,width:w,height:80}});
  await m.ctx.close();}
 // 3 signed in
 ({pg,errs,ctx}=await mk({me:{sub:'1',name:'سعد',email:'s@x.com'}}));
 t('signed-in: avatar visible',await pg.locator('#hdr-avatar').isVisible());
 t('signed-in: avatar shows first letter',(await pg.locator('#hdr-avatar').innerText()).trim()==='س');
 t('signed-in: sign-in button hidden',!(await pg.locator('#hdr-signin').isVisible()));
 const ab=await pg.locator('#hdr-avatar').boundingBox();t('avatar on the left',ab.x+ab.width/2<195);
 await pg.screenshot({path:''+(process.env.SHOTS||'/tmp')+'/signed-in.png'});
 await pg.click('#hdr-avatar');await pg.waitForTimeout(700);
 t('avatar opens Settings tab',await pg.locator('#tab-settings.active').count()===1);
 t('account section shows name',(await pg.locator('#account-name').innerText())==='سعد');
 const hy=await pg.evaluate(()=>document.getElementById('h-account').getBoundingClientRect().top);t('scrolled to الحساب',hy<400,'top='+Math.round(hy));
 await ctx.close();
 // 4 failures
 for(const [name,o,re,stage] of [['config 500',{cfg:'500'},/[\u0600-\u06FF]/,'config'],['config network',{cfg:'net'},/[\u0600-\u06FF]/,'config'],['config empty',{cfg:'empty'},/[\u0600-\u06FF]/,'config'],['script load',{gsi:'block'},/[\u0600-\u06FF]/,'gsi-load'],['render',{gsi:'broken-render'},/[\u0600-\u06FF]/,'gsi-render']]){
  ({pg,errs,ctx}=await mk(o));await pg.click('#hdr-signin');await pg.waitForTimeout(900);
  const txt=await pg.locator('#signin-status').innerText();
  t(name+': Arabic msg',re.test(txt),txt);t(name+': console.error',errs.some(e=>e.includes(stage)),errs[0]);await ctx.close();}
 for(const [name,post,re] of [['POST 500',{post:'500'},/[\u0600-\u06FF]/],['POST 401',{post:'401'},/[\u0600-\u06FF]/]]){
  ({pg,errs,ctx}=await mk(post));await pg.click('#hdr-signin');await pg.waitForSelector('#fakeg');await pg.evaluate(()=>window.__cb({credential:'x'}));await pg.waitForTimeout(500);
  const txt=await pg.locator('#signin-status').innerText();t(name+': Arabic msg',re.test(txt),txt);t(name+': console.error post',errs.some(e=>e.includes('post')));await ctx.close();}
 await b.close();srv.close();console.log(`\nUI SUMMARY: ${pass} passed, ${fail} failed`);process.exit(fail?1:0);
})();
