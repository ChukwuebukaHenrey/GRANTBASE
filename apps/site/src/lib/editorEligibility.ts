import { supabase } from './supabase';
import { LEVEL_LABEL, STATE_LABEL } from '../../../../packages/catalogue/src/display.ts';
import { validateRule, type RuleProblem } from '../../../../packages/eligibility/src/engine.ts';

type Quote = { id: number; field: string; url: string; quote: string };
type Draft = { cycle: { id: string; status: string; completeness?: string }; evidence: Quote[]; revision: string };
type Proposal = { p_field: string; p_values: string[]; p_evidence_id: number };
const choices: Record<string,Record<string,string>> = {
  level:LEVEL_LABEL, state_of_origin:STATE_LABEL, citizenship:{NG:'Nigerian'},
};

export function eligibilityPanel(viewer: string, onEdit: () => void,
  submit: (verify: boolean, payload: Proposal) => void) {
  const root = document.getElementById('app')!;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#' + id)!;
  const controls = get<HTMLFieldSetElement>('rule-controls');
  const field = get<HTMLSelectElement>('rule-field');
  const quote = get<HTMLSelectElement>('rule-evidence');
  const values = get('rule-values');
  const save = get<HTMLButtonElement>('rule-save');
  const clear = get<HTMLButtonElement>('rule-clear');
  const status = get('rule-status');
  const reason = get('rule-reason');
  const source = get<HTMLAnchorElement>('rule-source');
  let quotes: Quote[] = [];
  let editing = false, verify = false, blocked = false, request = 0;
  let label = 'Manual review';

  let coverageId = 0;
  async function coverage() {
    const seq = ++coverageId;
    const summary = get('eligibility-coverage');
    const retry = get<HTMLButtonElement>('coverage-retry');
    retry.hidden = true;
    const {data,error} = await supabase.rpc('editor_eligibility_coverage');
    if (seq !== coverageId) return;
    if (error || ![data?.verified,data?.published,data?.pending].every(Number.isSafeInteger)) {
      summary.textContent = 'Eligibility coverage unavailable.';
      retry.hidden = false;
      return;
    }
    summary.textContent = data.verified + ' of ' + data.published + ' published listings have verified rules. ' +
      data.pending + ' awaiting independent review.';
  }
  get('coverage-retry').onclick = coverage;
  void coverage();

  function showQuote() {
    const item = quotes.find(q => String(q.id) === quote.value);
    get('rule-text').textContent = item?.quote ?? '';
    source.hidden = true;
    source.removeAttribute('href');
    if (!item || !URL.canParse(item.url)) return;
    const url = new URL(item.url);
    if (url.protocol !== 'https:' || url.username || url.password) return;
    source.hidden = false;
    source.href = url.href;
    source.textContent = 'Read the official source on ' + url.hostname;
  }
  function reset() {
    editing = false;
    clear.hidden = true;
    field.value = '';
    quote.replaceChildren(new Option('Choose an eligibility quote',''));
    values.replaceChildren();
    showQuote();
    reason.textContent = '';
  }
  function state(value: string, note: string, block = false) {
    label = value;
    blocked = block;
    status.textContent = value + '. ' + note;
  }
  function fresh() {
    request++;
    controls.hidden = true;
    reset();
    state('Manual review','Save a draft with an official eligibility quote to propose a rule.');
  }
  clear.onclick = () => { reset(); onEdit(); };
  controls.onchange = event => {
    editing = true;
    clear.hidden = false;
    reason.textContent = '';
    if (event.target === field) {
      values.replaceChildren();
      quote.replaceChildren(new Option('Choose an eligibility quote',''));
      if (field.value) {
        for (const [id,name] of Object.entries(choices[field.value])) {
          if (id === 'any') continue;
          const item = document.createElement('label');
          item.append(Object.assign(document.createElement('input'),{type:'checkbox',value:id}), ' ' + name);
          values.append(item);
        }
        for (const q of quotes.filter(q => q.field === 'eligibility' || q.field === 'eligibility.' + field.value)) {
          quote.add(new Option(q.quote.slice(0,80),String(q.id)));
        }
        if (quote.options.length === 1) reason.textContent = 'Save an eligibility quote for this requirement first.';
      }
    }
    showQuote();
    onEdit();
  };
  save.onclick = () => {
    const selected = [...values.querySelectorAll<HTMLInputElement>('input:checked')].map(input => input.value);
    if (!field.value || !selected.length || !quote.value || source.hidden) {
      reason.textContent = 'Choose a requirement, at least one value and a saved quote from an official HTTPS page.';
      return;
    }
    submit(verify,{p_field:field.value,p_values:selected,p_evidence_id:Number(quote.value)});
  };

  async function read(id: string, revision: string, draft?: Draft): Promise<RuleProblem[]> {
    const mine = ++request;
    controls.hidden = true;
    reset();
    state('Checking rules','Please wait.',true);
    // A saved draft may have new evidence IDs. Never combine a newer listing with our older revision.
    const [{data:spec,error}, listing] = await Promise.all([
      supabase.from('eligibility_spec').select('rule,verified,source_conflict,encoded_by,version,evidence_id').eq('cycle_id',id).maybeSingle(),
      draft ? {data:draft,error:null} : supabase.rpc('load_editor_draft',{p_cycle_id:id}),
    ]);
    if (mine !== request) return [];
    const doc = listing.data as Draft | null;
    if (error || listing.error || doc?.cycle?.id !== id || doc.revision !== revision || !Array.isArray(doc.evidence)) {
      state('Rule unavailable','Reopen the latest listing before publishing.',true);
      return [];
    }
    const issues = spec ? validateRule(spec.rule) : [];
    const managed = spec?.evidence_id != null;
    const held = ['closed','quarantined'].includes(doc.cycle.status);
    const writable = ['draft','in_review'].includes(doc.cycle.status) ||
      (managed && (doc.cycle.status === 'published' || (held && spec.verified === false)));
    quotes = doc.evidence.filter(q => Number.isSafeInteger(q.id) && (q.field === 'eligibility' || q.field.startsWith('eligibility.')));
    const linked = quotes.some(q => q.id === spec?.evidence_id && q.url === spec?.rule?.evidence?.url &&
      q.quote === spec.rule.evidence.quote && (q.field === 'eligibility' || q.field === 'eligibility.' + spec.rule.pred?.field));
    if (spec?.source_conflict || issues.some(i => i.severity === 'error')) {
      state(spec?.source_conflict ? 'Sources conflict' : 'Invalid rule','Resolve this rule before publishing.',true);
    } else if (spec && (!managed || spec.rule.kind !== 'pred' || !Object.hasOwn(choices,spec.rule.pred.field))) {
      state(spec.verified ? 'Verified rule' : 'Manual review','Existing complex or legacy rule. This editor cannot replace it.',managed && !spec.verified);
    } else if (doc.cycle.completeness && doc.cycle.completeness !== 'partial') {
      state('Manual review','Single-condition checks require a listing marked partially assessed.',managed);
    } else if (spec?.verified && linked) {
      state('Verified rule',held ? 'A second staff member confirmed this requirement. The listing remains ' + doc.cycle.status + '.' :
        'A second staff member confirmed this requirement. Corrections require a new review before publication.');
      verify = false;
      controls.hidden = !writable;
      save.textContent = 'Propose correction';
    } else if (!writable) {
      state('Manual review','Rules can be proposed only on unpublished drafts and listings in review.',managed);
    } else {
      verify = !!spec && linked && spec.encoded_by !== viewer;
      state(!spec ? 'Manual review' : !linked ? 'Evidence changed' : 'Pending verification',
        !quotes.length ? 'Add and save an official eligibility quote below.' :
        verify ? 'Read the official source and enter the requirement independently. The two entries must agree.' :
        spec && linked ? 'Another staff member must verify your proposal. You can correct it here.' :
        'This checks one requirement. Students must still review the other criteria on the official page.',managed);
      controls.hidden = !quotes.length;
      save.textContent = verify ? 'Verify independently' : spec && linked ? 'Correct proposal' : 'Propose rule';
    }
    return issues;
  }
  fresh();
  return {
    fresh, read, coverage,
    get label() { return label; },
    get blocked() { return blocked; },
    get editing() { return editing; },
    lock(value: boolean) { controls.disabled = value; status.hidden = value; get('rule-lock').hidden = !value; },
    error(message: string) { reason.textContent = message; },
  };
}
