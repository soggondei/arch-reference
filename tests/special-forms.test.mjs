import test from 'node:test';
import assert from 'node:assert/strict';
import {resources,resourceEdition,lawLinks,publishedGuidance} from '../lib/work-register.ts';

test('both promulgated forms offer HWP and PDF, and the draft is no longer served',()=>{
  assert.equal(resourceEdition,'20261217');
  assert.ok(lawLinks.some(([,u])=>u.endsWith('lsiSeq=292483')));
  assert.equal(new Set(resources.map(r=>r.key)).size,resources.length);
  for(const r of resources){
    assert.match(r.sha256,/^[0-9a-f]{64}$/);
    assert.doesNotMatch(r.key+r.name+r.source,/draft|입법예고|제정안/);
  }
  for (const num of [1,2]){
    const rows=resources.filter(r=>r.key.startsWith('form-'+num));
    assert.deepEqual(rows.map(r=>r.ext),['pdf','hwp']);
    assert.ok(rows.every(r=>r.name.includes('제'+num+'호')));
  }
  assert.ok(resources.find(r=>r.key==='decree').name.includes('36922'));
  assert.ok(resources.some(r=>r.key==='packet'));
});

test('old snapshots retain stable keys while displaying current help only for special cases',()=>{
  const b={special:true,checks:[{id:'firerule',source:'입법예고안'}],
    docs:[{id:'form1',source:'입법예고안'}, {id:'other',source:'실무 자료'}]};
  const before=structuredClone(b);
  const next=publishedGuidance(b);
  assert.deepEqual(b,before);
  assert.deepEqual(next.docs.map(d=>d.id),['form1','other']);
  assert.equal(next.docs[1],b.docs[1]);
  assert.equal(next.docs[0].source,'공포 시행령');
  assert.match(next.checks[0].ref,/제7조/);
  assert.equal(publishedGuidance(next),next);
  const custom={...b,special:false};
  assert.equal(publishedGuidance(custom),custom);
});
