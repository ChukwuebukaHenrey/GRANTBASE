import test from 'node:test';
import assert from 'node:assert/strict';
import { activePage } from '../src/active-html.ts';
import type { DirectoryRow } from '../../../apps/site/src/lib/directory.ts';

const now='2026-12-30T18:00:00Z';
function row(n:number) {
  return {
    cycle_id:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'), version_id:n,
    programme_slug:'grant-'+n, programme_name:'Student award '+n, type:'grant',
    summary:'Apply through the organiser.', deadline_at:'2027-01-02T21:00:00Z', rolling:false,
  } as DirectoryRow;
}

test('expiry shifts cards between static pages without stranding or duplicating any open item', () => {
  const original=Array.from({length:27},(_,i)=>row(i+1));
  const remaining=original.slice(2);
  const first=activePage(remaining,1,now);
  assert.equal(first.last,2);
  assert.deepEqual(original.slice(0,24).filter(d=>first.retain(d.cycle_id,String(d.version_id))),original.slice(2,24));
  assert.deepEqual([...first.fill().matchAll(/data-cycle="([^"]+)"/g)].map(m=>m[1]),original.slice(24,26).map(d=>d.cycle_id));
  const next=activePage(remaining,2,now);
  assert.deepEqual(original.slice(24).filter(d=>next.retain(d.cycle_id,String(d.version_id))),[original[26]]);
  assert.equal(next.fill(),'');
  const small=activePage(remaining.slice(0,24),2,now);
  assert.equal(small.page,1);
  assert.equal(small.last,1);
  assert.equal(activePage([],1,now).fill(),'');
});

test('moved or replaced cards use validated paths and escape all display text', () => {
  const d={...row(2),programme_name:'Name & <img src=x>',summary:'</p><script>invalid</script>',type:'"bad'};
  const page=activePage([d],1,now);
  assert.equal(page.retain(d.cycle_id,'1'),false);
  const html=page.fill();
  assert.doesNotMatch(html,/<img|<script|data-type=""bad/);
  assert.ok(html.includes('href="/p/grant-2/'+d.cycle_id+'"'));
  assert.match(html,/Name &amp; &lt;img/);
  assert.match(html,/WAT/);
  assert.throws(()=>activePage([{...d,programme_slug:'<test>'}],1,now).fill(),/Invalid programme slug/);
});

test('a fee warning and its exact cost survive pagination shifts without injecting source markup', () => {
  const feeRow={...row(26),free:false,fee_note:'Entry fee £15 <check> & handling'};
  const card=activePage([feeRow],1,now).fill();
  assert.match(card,/badge danger">Application fee</);
  assert.match(card,/Entry fee £15 &lt;check&gt; &amp; handling/);
  assert.doesNotMatch(card,/<check>|Free to apply/);
  const unknown=activePage([{...feeRow,free:null,fee_note:'Confirm with the organiser.'}],1,now).fill();
  assert.match(unknown,/Application fee unknown/);
  assert.match(unknown,/Confirm with the organiser/);
  assert.doesNotMatch(unknown,/Free to apply/);
  assert.match(activePage([{...feeRow,free:true,fee_note:null}],1,now).fill(),/Free to apply/);
});

test('when a two-page directory shrinks to one, the former last page starts with the earliest active deadline', () => {
  const active=Array.from({length:24},(_,i)=>row(i+2));
  const page=activePage(active,2,now);
  assert.equal(page.page,1);
  assert.equal(page.retain(row(25).cycle_id,'25'),false);
  assert.deepEqual([...page.fill().matchAll(/data-cycle="([^"]+)"/g)].map(m=>m[1]),active.map(d=>d.cycle_id));
});
