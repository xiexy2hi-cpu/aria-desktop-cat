// Drive the actual Settings renderer of the CI-only isolated Windows build.
// HTTP requests use the real feedback Worker handler with local SQLite.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import worker from '../feedback-service/worker.mjs';
import {fixtureDb} from '../feedback-service/sqlite-fixture.mjs';

export async function verifyPackagedFeedback(c,until) {
  const {sqlite,db}=fixtureDb();
  const token='local-isolated-feedback-test-secret-only';
  const env={FEEDBACK_DB:db,FEEDBACK_ADMIN_TOKEN:token};
  const observed=[];
  const server=createServer(async(req,res)=>{
    try{
      const chunks=[];
      for await (const chunk of req)chunks.push(chunk);
      const body=Buffer.concat(chunks);
      const isPost=req.method==='POST'&&req.url==='/v1/feedback';
      if(isPost) observed.push(JSON.parse(body.toString('utf8')));
      const response=await worker.fetch(new Request('http://127.0.0.1:8792'+req.url,{
        method:req.method,headers:req.headers,
        ...(req.method==='GET'||req.method==='HEAD'?{}:{body}),
      }),env);
      if(isPost&&observed.length===1){
        assert.equal(response.status,201);
        // Simulate a lost receipt after successful storage, not a lost write.
        res.writeHead(503,{'content-type':'application/json'});res.end('{"error":"test receipt lost"}');return;
      }
      res.writeHead(response.status,Object.fromEntries(response.headers.entries()));
      res.end(Buffer.from(await response.arrayBuffer()));
    }catch{
      res.writeHead(500);res.end();
    }
  });
  try {
    await new Promise((ok,no)=>{server.once('error',no);server.listen(8792,'127.0.0.1',ok)});
    await until(()=>c.eval(`(() => {
      const panel=document.getElementById('feedbackPanel');
      const input=document.getElementById('feedbackText');
      return !panel.open && !!input.closest('details:not([open])') && document.getElementById('feedbackSend').disabled;
    })()`),'Feedback entry is not compact or empty form is enabled');
    await c.call('Page.bringToFront');
    await c.eval("document.querySelector('#feedbackPanel summary').click(); document.getElementById('feedbackText').focus();");
    const suggestion='QA 测试建议：希望小猫陪我读书';
    await c.call('Input.insertText',{text:suggestion});
    await until(()=>c.eval("document.getElementById('feedbackText').value === "+JSON.stringify(suggestion)+" && !document.getElementById('feedbackSend').disabled"),'Feedback form did not accept typed text');
    await sleep(400);
    try {
      const shot=await c.call('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
      writeFileSync('aria-settings-feedback.png',Buffer.from(shot.data,'base64'));
    } catch {
      const {x,y,w,h,dpr}=await c.eval('({x:screenX,y:screenY,w:outerWidth,h:outerHeight,dpr:devicePixelRatio})');
      const [sx,sy,sw,sh]=[x,y,w,h].map(n=>Math.round(n*dpr));
      const capture=`Add-Type -AssemblyName System.Drawing; $bmp=New-Object System.Drawing.Bitmap(${sw},${sh}); $g=[System.Drawing.Graphics]::FromImage($bmp); try { $g.CopyFromScreen(${sx},${sy},0,0,$bmp.Size); $bmp.Save('aria-settings-feedback.png',[System.Drawing.Imaging.ImageFormat]::Png) } finally { $g.Dispose(); $bmp.Dispose() }`;
      execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',capture],{timeout:10000});
    }
    await c.eval("document.getElementById('feedbackSend').click()");
    await until(()=>c.eval("document.getElementById('feedbackStatus').textContent.includes('还没确认收到') && !document.getElementById('feedbackSend').disabled"),'Failure status or retry not shown');
    assert.equal(await c.eval("document.getElementById('feedbackText').value"),suggestion);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM feedback').get().n,1,'First request really stored');
    await c.eval("document.getElementById('feedbackSend').click()");
    await until(()=>c.eval("document.getElementById('feedbackStatus').textContent.includes('建议已送达') && document.getElementById('feedbackText').value===''"),'Valid retry receipt did not clear text');
    assert.equal(observed.length,2);
    assert.deepEqual(observed[0],observed[1]);
    assert.deepEqual(Object.keys(observed[0]).sort(),['requestId','text']);
    const unauth=await fetch('http://127.0.0.1:8792/v1/admin/feedback');
    assert.equal(unauth.status,404);
    const auth=await fetch('http://127.0.0.1:8792/v1/admin/feedback?after=0',{headers:{authorization:'Bearer '+token}});
    assert.equal(auth.status,200);
    const body=await auth.json();
    assert.equal(body.items.length,1);
    assert.equal(body.items[0].text,suggestion);
    assert.equal(body.nextAfter,body.items[0].id);
    await c.eval("document.getElementById('feedbackPanel').open=false; window.scrollTo(0,0)");
    return true;
  }finally{
    await new Promise(resolve=>server.close(resolve));
    sqlite.close();
  }
}
