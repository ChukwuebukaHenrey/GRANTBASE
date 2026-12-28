import type { Post } from './types.ts';

function html(text: string) {
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}

export function gallery(entries: {file:string;post:Post;id?:string}[], label:string, release?:{expires:number;png:Buffer}) {
  const asset = (file:string) => release ? 'data:image/png;base64,'+release.png.toString('base64') : html(file)+'.png';
  return `<!doctype html><html lang="en-NG"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src 'self' data: file:;style-src 'unsafe-inline';script-src 'unsafe-inline';base-uri 'none';form-action 'none'">
  <title>Grantbase · Channel desk</title><style>
    *{box-sizing:border-box}body{font:16px/1.45 system-ui,sans-serif;background:#f5f3e9;color:#142c25;margin:auto;width:min(960px,94%)}
    header{padding:24px 0}h1{letter-spacing:-.06em;margin:0;font-size:clamp(2rem,6vw,3.5rem)}
    article{margin-bottom:24px;display:grid;grid-template-columns:minmax(0,390px) 1fr;gap:24px;padding:18px;background:white;border-radius:20px;align-items:center}
    img{display:block;width:100%;border-radius:8px}p{white-space:pre-wrap;margin:0 0 14px}section{min-width:0;overflow-wrap:anywhere}
    small{display:block;font-weight:bold;color:#375443}a,button{font:inherit;text-decoration:none;display:inline-block;background:#142c25;color:white;padding:12px 16px;border:none;border-radius:28px;cursor:pointer;margin:4px 4px 4px 0}
    button{background:#c9f36b;color:#142c25}a:focus-visible,button:focus-visible{outline:3px solid #1852bb}
    @media(max-width:680px){article{grid-template-columns:1fr;padding:10px;gap:16px}section{padding:6px}}
    @media(prefers-reduced-motion:no-preference){article{animation:arrive .3s ease-out}@keyframes arrive{from{opacity:.4;transform:translateY(7px)}}}
  </style><header><h1>Grantbase Channel desk</h1><strong>${html(label)}</strong></header><main>
  ${entries.map(({file,post,id})=>`<article><img src="${asset(file)}" alt="${html(post.card.items.map(i=>i.title).join(' • '))}">
    <section><p>${html(post.caption)}</p>${id ? '<small>Review ID '+html(id)+'</small>' : ''}
    ${id ? '' : `<div class="tools"><a download href="${html(file)}.png">Save card</a><button>Copy caption</button><span role="status"></span></div>`}</section></article>`).join('')}
  </main><script>
  const expires = ${release?.expires ?? 0};
  function expired() {
    if (!expires || Date.now()<expires) return false;
    for (const tools of document.querySelectorAll('.tools')) tools.textContent='Release window closed. Request a new preview.';
    return true;
  }
  if (expires && !expired()) {
    setTimeout(expired,Math.max(1,expires-Date.now()));
    const link=document.querySelector('a[download]');
    const image=document.querySelector('article img');
    link.href=image.src;
    link.download='grantbase.png';
    if (navigator.share && navigator.canShare) {
      const file=new File([Uint8Array.from(atob(image.src.split(',')[1]),c=>c.charCodeAt(0))],'grantbase.png',{type:'image/png'});
      const payload={files:[file],text:document.querySelector('article p').textContent};
      if (navigator.canShare(payload)) {
        const share=document.createElement('button');
        share.textContent='Share card and caption';
        share.onclick=async()=>{
          if (expired()) return;
          try { await navigator.share(payload); }
          catch (error) {
            if(error.name!=='AbortError') document.querySelector('[role=status]').textContent='Sharing failed. Save the card and copy the caption separately.';
          }
        };
        link.before(share);
      }
    }
  }
  document.addEventListener('visibilitychange',expired);
  document.addEventListener('click', event=>{if (expired()) event.preventDefault()},true);
  for (const button of document.querySelectorAll('a + button')) button.onclick = async () => {
    if (expired()) return;
    const caption=button.closest('section').querySelector('p');
    try {await navigator.clipboard.writeText(caption.textContent);button.nextElementSibling.textContent='Copied.'}
    catch {window.getSelection().selectAllChildren(caption);button.nextElementSibling.textContent='Caption selected. Choose Copy.'}
  }
  </script></html>`;
}
