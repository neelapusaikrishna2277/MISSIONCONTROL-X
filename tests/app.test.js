const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function freePort(){return await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})})}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(url, child){for(let i=0;i<80;i++){if(child.exitCode!==null)throw new Error('server exited before startup');try{const r=await fetch(url);if(r.ok)return}catch{}await sleep(100)}throw new Error('server did not become healthy')}
async function waitMission(base,id,predicate){for(let i=0;i<100;i++){const r=await fetch(`${base}/api/missions/${id}`);const d=await r.json();if(predicate(d.mission))return d.mission;await sleep(50)}throw new Error('mission did not reach expected state')}

test('HTTP API: mission lifecycle, retry, approval and deletion safety', { timeout: 20000 }, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'missioncontrol-'));
  const port=await freePort();const base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,[path.join(__dirname,'..','server.js')],{cwd:path.join(__dirname,'..'),env:{...process.env,PORT:String(port),DATABASE_PATH:path.join(dir,'test.sqlite'),APP_MODE:'demo',CORS_ORIGINS:base},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',x=>logs+=x);child.stderr.on('data',x=>logs+=x);
  t.after(()=>{child.kill('SIGTERM');fs.rmSync(dir,{recursive:true,force:true})});
  await waitFor(`${base}/api/health`,child);
  const health=await (await fetch(`${base}/api/health`)).json();assert.equal(health.status,'ok');
  const bad=await fetch(`${base}/api/missions`,{method:'POST',headers:{'content-type':'application/json'},body:'{broken'});assert.equal(bad.status,400);
  const normalRes=await fetch(`${base}/api/missions`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({objective:'Review sample service reliability and report findings',mode:'demo'})});assert.equal(normalRes.status,201);const normal=(await normalRes.json()).mission;
  const done=await waitMission(base,normal.id,m=>['COMPLETED','FAILED'].includes(m.state));assert.equal(done.state,'COMPLETED');assert.equal(done.graph.verified,true);
  const transientRes=await fetch(`${base}/api/missions`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({objective:'Inspect a simulated transient failure and recover',mode:'demo',scenario:'transient'})});const transient=(await transientRes.json()).mission;
  const retried=await waitMission(base,transient.id,m=>['COMPLETED','FAILED'].includes(m.state));assert.equal(retried.state,'COMPLETED');assert.ok(retried.graph.tasks.find(x=>x.id==='research').attempts>=2);
  const approvalRes=await fetch(`${base}/api/missions`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({objective:'Prepare a report that requires human approval',mode:'demo',scenario:'approval'})});const approvalMission=(await approvalRes.json()).mission;
  const waiting=await waitMission(base,approvalMission.id,m=>m.state==='AWAITING_APPROVAL');const approvals=(await (await fetch(`${base}/api/approvals`)).json()).approvals;const approval=approvals.find(a=>a.mission_id===waiting.id);assert.ok(approval);
  const approvedRes=await fetch(`${base}/api/approvals/${approval.id}/approve`,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(approvedRes.status,200);const approved=(await approvedRes.json()).mission;assert.equal(approved.state,'COMPLETED');assert.equal(approved.graph.tasks.find(x=>x.id==='execute').status,'completed');assert.equal(approved.graph.tasks.find(x=>x.id==='verify').status,'completed');assert.equal(approved.graph.tasks.find(x=>x.id==='report').status,'completed');
  const duplicate=await fetch(`${base}/api/approvals/${approval.id}/approve`,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(duplicate.status,409);
  const rejectRes=await fetch(`${base}/api/missions`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({objective:'Prepare an operation that must be rejected',mode:'demo',scenario:'rejection'})});const rejectMission=(await rejectRes.json()).mission;const rejectWaiting=await waitMission(base,rejectMission.id,m=>m.state==='AWAITING_APPROVAL');const pending=(await (await fetch(`${base}/api/approvals`)).json()).approvals.find(a=>a.mission_id===rejectWaiting.id);const rejectedRes=await fetch(`${base}/api/approvals/${pending.id}/reject`,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(rejectedRes.status,200);const rejected=(await rejectedRes.json()).mission;assert.equal(rejected.state,'REJECTED');assert.notEqual(rejected.graph.tasks.find(x=>x.id==='execute').status,'completed');
  const delRes=await fetch(`${base}/api/missions/${normal.id}`,{method:'DELETE'});assert.equal(delRes.status,200);assert.equal((await fetch(`${base}/api/missions/${normal.id}`)).status,404);
  assert.match(logs,/MissionControl AI listening/);
});
