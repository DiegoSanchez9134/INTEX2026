// Browser safety checks for production setup and offline caching.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

test('setup exchanges the fragment in a CSRF-protected POST and clears browser history', async () => {
  for (const valid of [true,false]) {
    const token='a'.repeat(64), csrf='b'.repeat(64), calls=[];
    const form={hidden:true,elements:{auth_csrf:{value:csrf},token:{value:''}}};
    const status={textContent:''},email={textContent:''};
    const document={querySelector:selector=>({'[data-production-setup]':form,'[data-setup-status]':status,'[data-setup-email]':email})[selector]};
    vm.runInNewContext(readFileSync(join(__dirname,'../public/js/account-setup.js'),'utf8'),{
      document,URLSearchParams,location:{hash:'#token='+token,pathname:'/accept-invitation'},history:{replaceState(...args){calls.push(args);}},
      async fetch(path,options){calls.push([path,options]);return {ok:valid,json:async()=>({email:'invited@example.test'})};}
    });
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls[0][2],'/accept-invitation');
    const [path,request]=calls[1];assert.equal(path,'/accept-invitation/inspect');assert.equal(request.method,'POST');assert.equal(request.redirect,'error');
    assert.equal(request.body.get('token'),token);assert.equal(request.body.get('auth_csrf'),csrf);
    assert.equal(form.hidden,!valid);assert.equal(form.elements.token.value,valid?token:'');
    if(valid)assert.equal(email.textContent,'invited@example.test');else assert.match(status.textContent,/invalid or expired/);
  }
});

test('offline service worker caches its static allowlist and never intercepts private admin or attachment requests',async()=>{
  const listeners={},cached=[],responses=[];
  vm.runInNewContext(readFileSync(join(__dirname,'../public/field-service-worker.js'),'utf8'),{
    URL,self:{location:{origin:'https://srca.example.test'},addEventListener(name,callback){listeners[name]=callback;},skipWaiting(){},clients:{claim(){}}},
    caches:{open:async()=>({addAll:async urls=>cached.push(...urls)}),keys:async()=>[],match:async path=>path},
    fetch:async()=>{throw new Error('offline');}
  });
  await new Promise(resolve=>listeners.install({waitUntil:promise=>promise.then(resolve)}));
  assert.ok(cached.includes('/field-offline-shell.html'));
  assert.ok(cached.every(path=>!path.startsWith('/admin') && !path.startsWith('/photos') && !path.startsWith('/field/reporting')));
  for(const path of ['/admin/users','/admin/content','/photos/1/link','/field/reporting/1/attachments/2'])listeners.fetch({request:{method:'GET',mode:'navigate',url:'https://srca.example.test'+path},respondWith:promise=>responses.push(promise)});
  assert.equal(responses.length,0);
  listeners.fetch({request:{method:'GET',mode:'navigate',url:'https://srca.example.test/field/projects/1'},respondWith:promise=>responses.push(promise)});
  assert.equal(await responses[0],'/field-offline-shell.html');
});
