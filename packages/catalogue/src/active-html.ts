import { PAGE_SIZE, type DirectoryRow } from '../../../apps/site/src/lib/directory.ts';
import { countdownLabel, listingBoundary, reviewExpiry } from './index.ts';
import { deadlineText } from './display.ts';
import { cyclePath } from './routes.ts';
import { safeJson } from './web.ts';

// Workers provides the streaming parser. Keep its small DOM-free contract local.
interface Tag {
  getAttribute(key:string):string|null;
  setAttribute(key:string,value:string):void;
  removeAttribute(key:string):void;
  remove():void;
  setInnerContent(value:string,options?:{html:boolean}):void;
  onEndTag(handler:(end:{before(value:string,options:{html:boolean}):void})=>void):void;
}
declare class HTMLRewriter {
  on(selector:string, handler:{element:(el:Tag)=>void}):this;
  transform(input:Response):Response;
}

const escape = (value:string) => value.replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');

// Expiry can move an item across a static page boundary. Keep every original
// card that still belongs here and supply a short, script-free link for each gap.
export function activePage(rows:DirectoryRow[], requested:number, nowIso:string) {
  const last = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(last, Math.max(1, requested));
  const missing = new Map(rows.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE).map(d=>[d.cycle_id,d]));
  function retain(id:string, version:string|null) {
    if (requested !== page || String(missing.get(id)?.version_id) !== version) return false;
    return missing.delete(id);
  }
  function fill() {
    return [...missing.values()].map(d => {
      const deadline = listingBoundary(d);
      const label = d.open_when_checked ? 'Deadline not listed' : countdownLabel(deadline,nowIso,d.rolling);
      const cost = d.free === false ? '<span class="badge danger">Application fee</span>'
        : d.free === true ? '<span class="cost">Free to apply</span>' : '<span class="badge">Application fee unknown</span>';
      const note = d.fee_note ? '<p class="fee-note"><strong>Cost</strong> <span>'+escape(d.fee_note)+'</span></p>' : '';
      return '<article class="card opp" data-cycle="'+escape(d.cycle_id)+'" data-version="'+escape(String(d.version_id))+
        '" data-slug="'+escape(d.programme_slug)+'" data-type="'+escape(d.type)+'"><h3><a href="'+cyclePath(d)+'">'+escape(d.programme_name)+'</a></h3>'+
        '<p class="badges">'+cost+'</p><p class="summary">'+escape(d.summary)+'</p>'+note+
        '<p class="badges deadline"><span class="meta">'+escape(deadlineText(d))+'</span>'+
        '<span class="badge" data-countdown="'+escape(deadline ?? '')+'" data-review-expires="'+escape(reviewExpiry(d) ?? '')+
        '" data-rolling="'+String(d.rolling === true)+'">'+escape(label)+'</span></p></article>';
    }).join('');
  }
  return {page,last,retain,fill};
}

export async function filterActiveHtml(response:Response, nowIso:string, rows:DirectoryRow[], requested:number):Promise<Response> {
  const ids = new Set(rows.map(d=>d.cycle_id));
  const counts = new Map<string,number>();
  for (const row of rows) counts.set(row.type,(counts.get(row.type) ?? 0)+1);
  const {page,last,retain,fill} = activePage(rows,requested,nowIso);
  const rewrite = new HTMLRewriter()
    .on('[data-active-cycle]',{element(el) {
      const end = el.getAttribute('data-ends');
      if (!ids.has(el.getAttribute('data-active-cycle')!) || (end && !(Number(end)>Date.parse(nowIso)))) el.remove();
    }})
    .on('[data-open-count]',{element(el) {
      const type = el.getAttribute('data-open-count');
      el.setInnerContent(String(type ? counts.get(type) ?? 0 : rows.length) + (requested ? '' : ' open'));
    }})
    .on('[data-countdown]',{element(el) {
      const deadline=el.getAttribute('data-countdown');
      if (deadline) el.setInnerContent(countdownLabel(deadline,nowIso));
    }});
  if (!requested) {
    rewrite.on('[data-category]',{element(el) {
      if (!counts.has(el.getAttribute('data-category')!)) el.remove();
    }}).on('[data-featured]',{element(el) {
      if (!el.getAttribute('data-featured')!.split(' ').some(id=>ids.has(id))) el.remove();
    }}).on('.featured article[data-cycle]',{element(el) {
      if (!ids.has(el.getAttribute('data-cycle')!)) el.remove();
    }});
  } else {
    const path = (n:number) => n<=1 ? '/discover' : '/discover/'+n;
    rewrite.on('#count',{element(el){ el.setInnerContent(rows.length+' open'); }})
      .on('#results',{element(el) {
        el.onEndTag(end=>end.before(fill(),{html:true}));
      }})
      .on('#results article',{element(el) {
        if (!retain(el.getAttribute('data-cycle')!,el.getAttribute('data-version'))) el.remove();
      }})
      .on('#directory-data',{element(el) {
        el.setAttribute('data-page',String(page));
        el.setInnerContent(safeJson(last===1 ? rows : null),{html:true});
      }})
      .on('#empty[data-had-results]',{element(el){
        if (!rows.length) el.onEndTag(end=>end.before('<p class="card empty" id="empty-catalogue">There are no open listings right now.</p>',{html:true}));
      }})
      .on('#pages',{element(el){ if (last===1) el.setAttribute('hidden',''); }})
      .on('#page-number',{element(el){ el.setInnerContent('Page '+page+' of '+last); }});
    for (const [selector,n] of [['#previous-page',page-1],['#next-page',page+1]] as const) {
      rewrite.on(selector,{element(el) {
        if (n<1 || n>last) el.setAttribute('hidden','');
        else { el.removeAttribute('hidden'); el.setAttribute('href',path(n)); }
      }});
    }
  }
  return rewrite.transform(response);
}
