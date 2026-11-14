const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const output = path.join(root, '.test-output');
fs.mkdirSync(output, { recursive: true });
const work = fs.mkdtempSync(path.join(output, 'run-'));
const source = fs.readFileSync(path.join(root, 'newapi-billing-export.user.js'), 'utf8');
const browserPath = [process.env.BROWSER_PATH, process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(value => value && fs.existsSync(value));
if (!browserPath) throw new Error('未找到 Chrome 或 Edge，请通过 BROWSER_PATH 指定浏览器可执行文件。');
const sleep = ms => new Promise(r=>setTimeout(r,ms));
class CDP {
  constructor(url) {
    this.ws = new WebSocket(url); this.ids=0; this.wait=new Map(); this.handlers=new Map();
    this.ready=new Promise((resolve,reject)=>{this.ws.onopen=resolve;this.ws.onerror=reject;});
    this.ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id){const p=this.wait.get(m.id);this.wait.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}else for(const f of this.handlers.get(m.method)||[]) Promise.resolve(f(m.params)).catch(e=>console.error('EVENT',e.message));};
  }
  async call(method,params={}){await this.ready;const id=++this.ids;return new Promise((resolve,reject)=>{this.wait.set(id,{resolve,reject});this.ws.send(JSON.stringify({id,method,params}));});}
  on(name,f){this.handlers.set(name,[...(this.handlers.get(name)||[]),f]);}
  async eval(expression){const r=await this.call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;}
}
(async()=>{
 const profile=path.join(work,'verify-profile-'+Date.now());
 const chrome=spawn(browserPath,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
 let cdp;
 try {
  let port;
  for(let i=0;i<100;i++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];break;}catch{await sleep(100);}}
  if(!port)throw Error('Chrome debugging port unavailable');
  const target=await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT'})).json();
  cdp=new CDP(target.webSocketDebuggerUrl);await cdp.ready;
  await cdp.call('Page.enable');await cdp.call('Runtime.enable');
  const downloads=path.join(work,'downloads-'+Date.now());fs.mkdirSync(downloads,{recursive:true});
  await cdp.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await cdp.call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  let scenario, calls=[];
  const records=Array.from({length:1234},(_,i)=>({id:i+1,created_at:1780000000-i,type:i%3===0?5:2,token_name:i===0?'=HYPERLINK("x")':'token-a',model_name:'gemini-test',group:'default',prompt_tokens:8000+i,completion_tokens:100,quota:4129,use_time:18,is_stream:true,content:i===0?'含逗号,引号"和\n换行':'ok',other:JSON.stringify({cache_tokens:12,cache_creation_tokens:3,frt:10100}),request_id:'req-'+i}));
  function bodyFor(url){
   const p=Number(url.searchParams.get('p')||1);const size=Number(url.searchParams.get('page_size')||10);
   const exportCall=size===100;
   const previous=calls.filter(x=>x.p===p&&x.size===size).length;
   const total=scenario.total??1234;
   let items=records.slice((p-1)*size,Math.min(p*size,total));
   if(scenario.syntheticIds)items=items.map((r,i)=>({...r,id:i+1}));
   if(scenario.driftFirst&&exportCall&&p===1&&previous>0)items=items.map((r,i)=>i? r:{...r,quota:999});
   if(scenario.driftLast&&exportCall&&p===Math.ceil(total/size)&&previous>0)items=items.map((r,i)=>i? r:{...r,quota:999});
   if(scenario.shortPage&&exportCall&&p===2)items=items.slice(1);
   const effectiveTotal=scenario.totalChange&&exportCall&&p===2?total+1:total;
   return {success:!scenario.apiError,data:scenario.invalidData?items:{items,total:effectiveTotal,page:scenario.wrongPage&&p===2?1:p,page_size:size}};
  }
  const html=`<!doctype html><meta charset="utf-8"><title>账单测试</title><style>body{margin:0;font:14px system-ui;background:#f4f7f4;color:#263b32}header{height:68px;border-bottom:1px solid #d5dfd7;background:#e5eee3;display:flex;align-items:center;padding:0 24px;font-size:18px;font-weight:600}aside{position:absolute;top:68px;bottom:0;width:220px;padding:30px 20px;border-right:1px solid #d5dfd7}aside div{padding:12px;background:#dbeae0;color:#18725c;border-radius:8px}main{margin:24px 24px 0 244px;background:white;padding:24px;border:1px solid #d5dfd7;border-radius:12px}.filters{display:flex;gap:12px;align-items:center;margin:20px 0}input{padding:8px;border:1px solid #cbd6d0;border-radius:6px}button{padding:7px 16px;border:1px solid #cbd6d0;border-radius:6px;background:white;color:#18725c}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:18px 8px;border-bottom:1px solid #e0e6e1;font-weight:400}</style><header>New API</header><aside><div>计费详情</div></aside><main><strong>消费记录</strong><div class="filters"><input value="2026-01-01 ～ 2026-11-14"><input value="gemini-test"><button id="query">查询</button></div><table><tr><th>时间</th><th>令牌</th><th>模型</th><th>类型</th><th>输入</th><th>输出</th><th>费用</th></tr>${'<tr><td>2026-11-14 10:39:42</td><td>token-a</td><td>gemini-test</td><td>消费</td><td>8038</td><td>457</td><td>$0.008258</td></tr>'.repeat(7)}</table></main>`;
  cdp.on('Fetch.requestPaused',async e=>{
    const url=new URL(e.request.url);let status=200,body,headers=[{name:'Content-Type',value:'application/json'}];
    if(url.pathname==='/console/log'||url.pathname==='/custom-billing') {body=html;headers=[{name:'Content-Type',value:'text/html;charset=utf-8'}];}
    else if(/\/api\/log(?:\/self)?\/?$/.test(url.pathname)){
      const result=bodyFor(url);const p=Number(url.searchParams.get('p'));const size=Number(url.searchParams.get('page_size'));
      calls.push({p,size,url:e.request.url,headers:e.request.headers});
      if(scenario.networkFail&&size===100&&p===2)status=503;
      if(scenario.authFail&&size===100)status=401;
      if(scenario.retry&&size===100&&p===2&&calls.filter(c=>c.p===2&&c.size===100).length===1)status=429;
      if(scenario.htmlError&&size===100){body='<html>login</html>';headers=[{name:'Content-Type',value:'text/html'}];}else body=JSON.stringify(result);
    } else {body='';status=204;}
    await cdp.call('Fetch.fulfillRequest',{requestId:e.requestId,responseCode:status,responseHeaders:headers,body:Buffer.from(body).toString('base64')});
  });
  await cdp.call('Fetch.enable',{patterns:[{urlPattern:'*'}]});
  const passes=[];
  async function setup(settings={}){
    scenario=settings;calls=[];
    await cdp.call('Page.navigate',{url:'https://fixture.test'+(settings.manual?'/custom-billing':'/console/log')});
    for(let i=0;i<100;i++){try{if(await cdp.eval('!!document.querySelector("#query")'))break;}catch{}await sleep(20);}
    await cdp.eval(`window.unsafeWindow=window;window.GM_registerMenuCommand=(name,fn)=>window.__menu=fn;window.__native={fetch,open:XMLHttpRequest.prototype.open,send:XMLHttpRequest.prototype.send,setRequestHeader:XMLHttpRequest.prototype.setRequestHeader};
      localStorage.setItem('quota_per_unit','500000');localStorage.setItem('status',JSON.stringify({quota_per_unit:500000,usd_exchange_rate:7}));localStorage.setItem('quota_display_type','${settings.currency||'USD'}');
      ${settings.noUnit?"localStorage.removeItem('quota_per_unit');localStorage.setItem('status','{}');":''}
      document.querySelector('#query').onclick=()=>{const u='/api/log/${settings.admin?'':'self/'}?p=1&page_size=10&type=0&token_name=token-a&model_name=gemini-test&start_timestamp=1700000000&end_timestamp=1999999999&group=default';
      ${settings.transport==='fetch'?`fetch(${settings.urlObject?'new URL(u,location.href)':'u'},{headers:{'New-Api-User':'7',Authorization:'Bearer fixture'}}).then(r=>r.json())`:`const x=new XMLHttpRequest();x.open('GET',u);x.setRequestHeader('My-API-User','7');x.setRequestHeader('Authorization','Bearer fixture');x.send()`}};`);
    const instrumented=source.replace("GM_registerMenuCommand('导出账单 CSV', start);","window.__test={cell,makeCSV,readPage};GM_registerMenuCommand('导出账单 CSV', start);");
    await cdp.eval(instrumented);
    assert.equal(await cdp.eval('!!document.querySelector("#newapi-csv-export")'),false);
    assert.equal(calls.length,0);
    await cdp.eval('__menu()');
    if(settings.manual){assert.match(await status(),/请点击/);assert.equal(calls.length,0);}
  }
  async function status(){return await cdp.eval('document.querySelector("#newapi-csv-export")?.shadowRoot.querySelector(".status").textContent||""');}
  async function done(pattern=/已生成|未生成|失败|变化|失效|暂未适配|没有记录/){for(let i=0;i<600;i++){const s=await status();if(pattern.test(s))return s;await sleep(25);}throw Error('UI timeout: '+await status());}
  async function restored(){assert.equal(await cdp.eval('fetch===__native.fetch&&XMLHttpRequest.prototype.open===__native.open&&XMLHttpRequest.prototype.send===__native.send&&XMLHttpRequest.prototype.setRequestHeader===__native.setRequestHeader'),true);}
  async function shot(name,width=1440,height=900){await cdp.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});const r=await cdp.call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(work,name+'.png'),Buffer.from(r.data,'base64'));}
  if(process.argv.includes('--position-only')){
    await setup({manual:true});
    for(const [width,height,left] of [[1440,900,20],[390,844,16]]){
      await shot('left-'+width,width,height);
      const box=await cdp.eval('(()=>{const r=document.querySelector("#newapi-csv-export").shadowRoot.querySelector(".box").getBoundingClientRect();return {left:r.left,right:r.right,width:r.width}})()');
      assert.equal(box.left,left);assert(box.right<=width);console.log('Position verified',width,JSON.stringify(box));
    }
    await cdp.eval('document.querySelector("#newapi-csv-export").shadowRoot.querySelector(".close").click()');await restored();return;
  }
  await setup({syntheticIds:true});assert.match(await done(),/1234/);await restored();
  assert.equal(calls.filter(c=>c.size===100).length,15);
  assert(calls.filter(c=>c.size===100).every(c=>new URL(c.url).searchParams.get('model_name')==='gemini-test'&&Number(new URL(c.url).searchParams.get('end_timestamp'))<1999999999));
  assert(calls.every(c=>Object.keys(c.headers).some(k=>k.toLowerCase()==='my-api-user'&&c.headers[k]==='7')));
  await shot('success-1440');await shot('success-390',390,844);
  // Inspect generated Blob without changing the production download implementation.
  for(let i=0;i<50&&!fs.readdirSync(downloads).some(f=>f.endsWith('.csv'));i++)await sleep(50);
  const file=fs.readdirSync(downloads).find(f=>f.endsWith('.csv'));assert(file,'CSV download missing');
  const bytes=fs.readFileSync(path.join(downloads,file));assert.equal(bytes.subarray(0,3).toString('hex'),'efbbbf');
  const output=bytes.toString('utf8');assert(output.includes('0.0082580000'));assert(output.includes("'=HYPERLINK"));assert(output.includes('10100'));assert(output.includes('含逗号,引号""和\n换行'));passes.push('13-page XHR export: 1234 records, filters, auth headers, BOM, CSV escaping, formula safety, raw records, download, hook restoration');
  await setup({total:5,transport:'fetch',urlObject:true,currency:'CNY'});assert.match(await done(),/5/);await restored();passes.push('fetch URL-object query and CNY config');
  await setup({total:0});assert.match(await done(),/没有记录/);await restored();passes.push('empty result');
  for(const [settings,pattern,label] of [
    [{total:120,shortPage:true},/不完整/,'short page rejected'],
    [{total:120,totalChange:true},/变化/,'changing count rejected'],
    [{total:120,wrongPage:true},/页码/,'wrong page rejected'],
    [{total:120,driftFirst:true},/变化/,'changed first page rejected'],
    [{total:120,driftLast:true},/变化/,'changed last page rejected'],
    [{total:120,authFail:true},/登录已失效/,'expired session handled'],
    [{total:120,networkFail:true},/HTTP 503/,'server failure retried then rejected'],
    [{total:120,htmlError:true},/非 JSON/,'HTML login response rejected'],
    [{total:120,invalidData:true},/暂未适配/,'unsupported schema rejected'],
    [{total:120,apiError:true},/拒绝/,'API denial handled']
  ]) {await setup(settings);const result=await done(new RegExp(pattern.source+'|已生成'));assert.match(result,pattern);await restored();assert.equal(await cdp.eval('document.querySelector("#newapi-csv-export").shadowRoot.querySelector(".primary").hidden'),true);passes.push(label);}
  await setup({total:120,retry:true});assert.match(await done(),/120/);assert.equal(calls.filter(c=>c.p===2&&c.size===100).length,3);passes.push('rate-limit retry');
  await setup({total:2,noUnit:true});assert.match(await done(),/2/);assert.match(await cdp.eval('document.querySelector("#newapi-csv-export").shadowRoot.querySelector(".detail").textContent'),/费用列留空/);passes.push('missing conversion config leaves costs blank');
  await setup({manual:true});await shot('waiting-1440');await cdp.eval('document.querySelector("#newapi-csv-export").shadowRoot.querySelector(".close").click()');await restored();assert.equal(calls.length,0);assert.equal(await cdp.eval('!!document.querySelector("#newapi-csv-export")'),false);passes.push('manual route waits without requests; cancel removes panel and restores APIs');
  await setup({total:2,admin:true});assert.match(await done(),/2/);passes.push('captured administrator log endpoint');
  const escaped = await cdp.eval(`['=1','+1','-cmd','@SUM(A1)','\\t=1','  =1'].map(x=>__test.cell(x).charCodeAt(1))`);
  assert(escaped.every(code=>code===39));assert.equal(await cdp.eval('__test.cell(-2)'), '"-2"');passes.push('formula-prefix edge cases and numeric negatives');
  await setup({total:120,shortPage:true});await done(/不完整/);await shot('error-1440');
  fs.writeFileSync(path.join(work,'verification.json'),JSON.stringify({passed:passes.length,checks:passes},null,2));
  console.log(JSON.stringify({passed:passes.length,checks:passes,screenshots:['success-1440.png','success-390.png','waiting-1440.png','error-1440.png']},null,2));
 }finally{if(cdp){try{await cdp.call('Browser.close');}catch{}cdp.ws.close();}chrome.kill();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
