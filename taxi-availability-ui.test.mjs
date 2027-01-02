import test from 'node:test';
import assert from 'node:assert/strict';
import { initAvailabilityLayer } from './taxi-availability-ui.js';
test('report renders locally, disabled feed cannot erase it, clearing removes it', async () => {
  class Element extends EventTarget {
    constructor() {super(); this.children=[]; this.value=''; this.checked=false;this.textContent='';}
    appendChild(node){ this.children.push(node); if (!this.value && node.value) this.value=node.value; }
  }
  const ids = ['toggle-taxi-availability','taxi-availability-status','taxi-report-panel','taxi-report-area','taxi-report-prompt','taxi-report-input','taxi-report-notice','taxi-report-copy','taxi-report-import','taxi-report-clear'];
  const els = Object.fromEntries(ids.map(id=>[id,new Element()]));
  const data = new Map(), markers=[];
  const oldDoc=globalThis.document, oldStore=globalThis.localStorage, oldFetch=globalThis.fetch;
  globalThis.document={getElementById:id=>els[id],createElement:()=>new Element()};
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)}});
  let requests=0;
  globalThis.fetch=async (url,options)=>{requests++;assert.equal(url,'/api/taxi-availability');assert.equal(options.method,undefined);return Response.json({configured:false,status:'disabled',areas:[]});};
  const layer={clearLayers:()=>{markers.length=0;},addTo(){return this;},remove(){}};
  const L={layerGroup:()=>layer,circleMarker:(coords)=>({bindTooltip(){return this;},bindPopup(p){this.popup=p;return this;},addTo(){markers.push({coords,popup:this.popup});return this;}})};
  try {
    initAvailabilityLayer({},L);
    assert.ok(els['taxi-report-prompt'].value.includes('Kampin keskus'));
    assert.equal(requests,0);
    els['taxi-report-input'].value=JSON.stringify({status:'ok',areaId:'kamppi-keskusta',observedAt:new Date().toISOString(),options:[{company:'Testi A',etaMinutes:3}]});
    els['taxi-report-import'].dispatchEvent(new Event('click'));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(requests,1);
    assert.equal(markers.length,1);
    assert.ok(markers[0].popup.children.some(n=>n.textContent.includes('Testi A – 3 min')));
    assert.ok(data.get('taksitutka_availability_private_reports_v1').includes('Testi A'));
    els['taxi-report-clear'].dispatchEvent(new Event('click'));
    assert.equal(markers.length,0);
    assert.equal(data.get('taksitutka_availability_private_reports_v1'),'[]');
  } finally{
    els['toggle-taxi-availability'].checked=false;
    els['toggle-taxi-availability'].dispatchEvent(new Event('change'));
    globalThis.document=oldDoc;Object.defineProperty(globalThis,'localStorage',{configurable:true,value:oldStore});globalThis.fetch=oldFetch;
  }
});