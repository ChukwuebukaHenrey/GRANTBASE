import assert from 'node:assert/strict';
import {test} from 'node:test';
import {button, card, type Settings} from '../../supabase/functions/automation/telegram.ts';

const cfg:Settings={admin:'12345',origin:'https://grantbase.example.org',token:'',secret:''};
const id='55555555-1111-4411-8000-555555555555';
const key='a'.repeat(32);
const candidate={
  parser:'prose-v1',url:'https://fund.org.ng/scholarships/example',title:'🎓 Science & Technology <Awards>',
  organiser:'Example Fund',eligibility:'Nigerian undergraduates',funding:'Tuition',fee_required:false,
  lines:{title:1,eligibility:5,route:12},
  guide:{route:'Direct application',steps:[{text:'Submit an application',source:'Official page · line 13'}]},
};

test('approval cards highlight the checks and retain the evidence and decision buttons',()=>{
  const prefix='🔎 Research · Drafted · Checks passed\n';
  const result=card({id,status:'pending',candidate},key,cfg,prefix);
  const bold=result.entities.filter(e=>e.type==='bold').map(e=>result.text.slice(e.offset,e.offset+e.length));

  assert.ok(result.text.startsWith(prefix));
  assert.ok(bold.includes(candidate.title+' · L1'));
  assert.ok(bold.includes('Eligibility'));
  assert.ok(bold.includes('How to apply'));
  assert.ok(bold.includes('Approve') && bold.includes('Reject'));
  assert.match(result.text,/1\. Submit an application · L13/);
  assert.match(result.text,/Check the source before approving/);
  assert.doesNotMatch(result.text,/&amp;|&lt;/);
  assert.deepEqual(result.reply_markup.inline_keyboard,[
    [{text:'Official source',url:candidate.url},{text:'Open editor',url:cfg.origin+'/admin'}],
    [button('p','Approve',id,key),button('r','Reject',id,key)],
  ]);
});

test('manual review cards identify the problem and offer only the existing rejection action',()=>{
  const result=card({id,status:'review',candidate:{...candidate,flags:['Check the deadline']}},key,cfg);

  assert.match(result.text,/Manual review · Check the deadline/);
  assert.match(result.text,/Open editor · Check the flagged details/);
  assert.match(result.text,/Reject · Choose a reason/);
  assert.doesNotMatch(result.text,/Approve/);
  assert.deepEqual(result.reply_markup.inline_keyboard[1],[button('r','Reject',id,key)]);
});

test('the complete message fits Telegram with eight cited steps and long Unicode fields',()=>{
  const steps=Array.from({length:8},(_,i)=>({text:'Apply '+('🧭'.repeat(400)),source:'Official page · line '+(999990+i)}));
  const result=card({id,status:'pending',candidate:{
    ...candidate,title:'a'.repeat(159)+'🎓',original_url:'https://old.example.com/one',
    eligibility:'e'.repeat(240),funding:'f'.repeat(240),guide:{...candidate.guide,watchOut:'c'.repeat(500),steps},
  }},key,cfg,'Research · Drafted · Checks passed\n');

  assert.ok(result.text.length<=4096);
  assert.doesNotMatch(result.text,/[\uD800-\uDFFF]/u);
  for(const [index] of steps.entries()) {
    assert.match(result.text,new RegExp(`^${index+1}\\. Apply .* · L${999990+index}$`,'m'));
  }
  assert.ok(result.entities.every(e=>e.offset>=0 && e.length>0 && e.offset+e.length<=result.text.length));
});
