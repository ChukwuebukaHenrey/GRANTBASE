import {draftFromHash,mailto} from './draft.ts';

const byId=(id:string)=>document.getElementById(id)!;
const open=byId('open') as HTMLAnchorElement;
const feedback=byId('feedback');
const fields=['to','subject','body'] as const;
const labels={to:'Recipient',subject:'Subject',body:'Message'};

function render() {
  const draft=draftFromHash(location.hash);
  byId('state').hidden=!!draft;
  byId('draft').hidden=!draft;
  feedback.textContent='';
  byId('team').textContent=draft?.team??'';
  for(const key of fields) byId(key).textContent=draft?.[key]??'';
  if(draft) open.href=mailto(draft);
  else {
    open.removeAttribute('href');
    byId('state').textContent='This link is incomplete. Open the latest email draft in your GrantBase Telegram chat.';
  }
}

for(const field of fields) {
  const button=document.querySelector<HTMLButtonElement>('[data-copy="'+field+'"]')!;
  button.addEventListener('click',async()=>{
    const value=byId(field);
    if(!value.textContent) return;
    try {
      await navigator.clipboard.writeText(value.textContent);
      feedback.textContent=labels[field]+' copied.';
    } catch {
      const range=document.createRange();
      range.selectNodeContents(value);
      const selection=window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      feedback.textContent='Press and hold the highlighted text, then choose Copy.';
    }
  });
}
render();
window.addEventListener('hashchange',render);
