// Match whole statements. Captures enter a draft only through closed vocabularies,
// validated numbers or the already verified organiser and application destination.
const fields = [
  'Agriculture','Applied Mathematics','Natural Science','Conservation','Architecture','Arts','Biology','Business','Business Administration','Chemistry','Civil Engineering',
  'Climate Science','Computer Science','Data Science','Economics','Education','Electrical Engineering','Engineering',
  'Environmental Science','Finance','Health Sciences','Humanities','Information Technology','Law','Mathematics',
  'Mechanical Engineering','Medicine','Nursing','Physics','Public Health','Science','Social Sciences','STEM','Technology',
];
const documents: Record<string,string> = {
  'academic transcript':'academic transcript', transcript:'academic transcript', transcripts:'academic transcripts',
  'academic transcripts':'academic transcripts', cv:'CV', résumé:'CV', resume:'CV', 'curriculum vitae':'CV',
  passport:'passport', 'passport copy':'passport copy', 'copy of your passport':'passport copy',
  'motivation letter':'motivation letter', 'personal statement':'personal statement', 'reference letter':'reference letter',
  'cover letter':'cover letter', 'research proposal':'research proposal', 'project proposal':'project proposal',
  'recommendation letter':'recommendation letter', 'admission letter':'admission letter', 'degree certificate':'degree certificate',
  proposal:'proposal', budget:'budget', 'project budget':'project budget', portfolio:'portfolio', 'application form':'application form',
  'pitch deck':'pitch deck', 'project description':'project description', 'project summary':'project summary',
  'completed application form':'completed application form','statement of purpose':'statement of purpose',
};
const article = /^(?:your|a|an|the) /;
export function materials(list:string) {
  const names = list.toLowerCase().split(/,\s*(?:and )?| and /).map(s=>s.replace(article,''));
  if (!names.length || names.some(s=>!Object.hasOwn(documents,s))) return null;
  const items = names.map(s=>documents[s]);
  if (items.length > 7 || new Set(items).size !== items.length) return null;
  return new Intl.ListFormat('en',{style:'long',type:'conjunction'}).format(items);
}

export function subjects(list:string) {
  if (/^(?:all|any) (?:academic )?(?:fields?|disciplines?|subjects?)(?: of study)?$/i.test(list)) return 'All disciplines';
  const items = list.toLowerCase().split(/,\s*(?:or |and )?| and | or /).map(item=>fields.find(f=>f.toLowerCase()===item));
  return items.length <= 5 && items.every(Boolean) && new Set(items).size===items.length ? items.join(' or ') : null;
}

const audience = /^(?:nigerian(?:s| (?:students|applicants|citizens|nationals|undergraduates|graduates|researchers|undergraduate students|postgraduate students))|(?:students|applicants|citizens|nationals|researchers) (?:from|of) nigeria|(?:students|applicants|candidates|researchers) (?:of (?:any|all) nationalit(?:y|ies)|from all countries|worldwide)|all nationalities)$/i;
const eligibilityStart = /^(?:(?:this|the) (?:programme|program|scholarship|grant|fellowship|internship|hackathon) is |applications are )?(?:open to|invited from|welcome from|we welcome applications from|applicants must be) (.+)$/i;
const eligibilityEnd = /^(.+?) (?:can apply|may apply|are eligible(?: to apply)?|are (?:welcome|invited|encouraged) to apply)(?: (?:in|from) (.+))?$/i;
export function audienceFacts(text:string) {
  const match = eligibilityStart.exec(text) ?? eligibilityEnd.exec(text);
  if (!match) return null;
  const [group,field,...extra] = match[1].split(/ (?:in|studying|pursuing (?:a )?degree in) /i);
  if (!audience.test(group) || field && match[2] || extra.length) return null;
  const list = field ?? match[2];
  const names = list ? subjects(list) : null;
  if (list && !names) return null;
  const nationality = /nigeria/i.test(group) ? 'Nigeria' : 'International';
  const level = /undergraduate/i.test(group) ? 'undergraduate' : /postgraduate/i.test(group) ? 'postgraduate' : null;
  const role = /researchers/i.test(group) ? 'researchers' : /graduates$/i.test(group) && !level ? 'graduates'
    : /students|undergraduates/i.test(group) ? 'students' : 'applicants';
  const label = nationality === 'Nigeria' ? 'Nigerian '+role : role[0].toUpperCase()+role.slice(1)+' of any nationality';
  return {nationality,level,label,names};
}

const currencies: Record<string,string> = {'₦':'NGN','£':'GBP','€':'EUR','US$':'USD'};
function money(text:string) {
  const match = /^(₦|£|€|US\$|NGN|GBP|EUR|USD|CAD|AUD)\s*([1-9]\d{0,2}(?:,\d{3}){1,3}|[1-9]\d{0,9})(\.\d{2})?$/i.exec(text);
  if (!match) return null;
  const code = match[1].toUpperCase();
  return (currencies[code] ?? code)+' '+match[2].replaceAll(',','')+(match[3] ?? '');
}
export function feeAmount(text:string) {
  if (/^(?:no (?:application )?fees?(?: (?:is|are) (?:required|charged))?|there is no (?:fee to apply|application fee)|free to apply|it is free to apply|applications? (?:are |is )?free|applying is free|applying costs nothing|there are no application or processing charges|we (?:do not|don['’]t) charge an application fee|applicants pay no application fee)$/i.test(text)) return 'No application fee';
  const fee = /^(?:(?:the |an )?application fee(?::| is| of| costs)? |(?:applicants|you) must pay an application fee of )(.+?)(?: is required| applies)?$/i.exec(text);
  return fee && money(fee[1]);
}

// Some publishers call the charge a submission fee or use a heading and
// an amount in a single row. Require confirmation of its scope by the owner.
export function feeSuggestion(text:string) {
  const fee = /^(?:application (?:submission fee|charge|cost)|fee to apply)(?::| is| of)? (.+)$/i.exec(text);
  return fee && money(fee[1]);
}

export function benefit(text:string) {
  const prize=/^winners (?:will )?receive a (cash prize|prize) of (.+)$/i.exec(text);
  if (prize) {
    const amount=money(prize[2]);
    return amount && 'a '+prize[1].toLowerCase()+' of '+amount+' for winners';
  }
  const value = text.replace(/^(?:(?:funding|benefits|award): |(?:successful|selected) (?:applicants|students|candidates|fellows|interns) (?:will )?receive |(?:recipients|fellows|interns|awardees|winners) (?:will )?receive |(?:this|the|each) (?:programme|scholarship|fellowship|internship|grant|award) (?:covers|provides|offers|includes) )/i,'');
  const parts = value.split(/ and /i);
  const items:string[] = [];
  for (const part of parts) {
    if (/^full tuition(?: coverage| fees)?$/i.test(part)) items.push('full tuition support');
    else if (/^(?:a )?(?:monthly )?stipend$/i.test(part)) items.push(/monthly/i.test(part) ? 'a monthly stipend' : 'a stipend');
    else {
      const amount = /^(?:a )?(monthly |annual )?(stipend|grant|award|salary|allowance|bursary|research grant|living allowance|travel allowance) of (.+?)( per month| per year| monthly| annually)?$/i.exec(part);
      if (!amount || amount[1] && amount[4]) return null;
      const cash = money(amount[3]);
      if (!cash) return null;
      const term = ((amount[1] ?? amount[4] ?? '').trim().toLowerCase());
      const rate = term ? /month/.test(term) ? 'monthly ' : 'annual ' : '';
      const name = rate+amount[2].toLowerCase();
      items.push((/^[aeiou]/.test(name)?'an ':'a ')+name+' of '+cash);
    }
  }
  return items.length <= 3 && new Set(items).size === items.length ? items.join(' and ') : null;
}

// Private review hints. A number inside a conditional sentence is evidence for
// what to check, never an unconditional award. These cannot unblock publication.
export function supportHint(text:string) {
  if (/\b(?:no|not|without|except|unless|excluding)\b/i.test(text)) return null;
  const cash=/\b(?:USD|EUR|GBP|NGN|JPY|CAD|AUD) [1-9][\d,]*(?:\.\d{2})?(?=\s|\.?$)|[£€₦][1-9][\d,]*(?=\s|\.?$)/i.exec(text);
  if (!cash || !/\b(?:grant|project|funding|bursary|salary|allowance|stipend|monthly|award|receive|per month|each month|contribution)\b/i.test(text)) return null;
  const amounts=text.match(/(?:\b(?:USD|EUR|GBP|NGN|JPY|CAD|AUD) |[£€₦])[1-9][\d,]*(?:\.\d{2})?/gi);
  if (amounts?.length!==1) return null;
  const term=/\b(?:monthly|per month|each month|gross\/month)\b/i.test(text)?' monthly':'';
  const gross=/\bgross\b/i.test(text)?' gross':'';
  return 'Check the conditions for '+cash[0].replace(/,$/,'')+gross+term+'.';
}

export function eligibilityHint(text:string) {
  if (/\b(?:not|except|ineligible|excluding|non[- ]nigerian|cannot|unless)\b/i.test(text)) return null;
  const audience=/\b(?:nigeria|nigerians?)\b/i.test(text)?'Nigeria':
    /\b(?:all nationalities|(?:any|every) nationality|(?:any country|all countries)|worldwide)\b/i.test(text)?'International':null;
  if (!audience || !/\b(?:open|welcome|eligible|apply|applications|invited)\b/i.test(text)) return null;
  return 'Check '+(audience==='Nigeria'?'the conditions for applicants from Nigeria':'the conditions for international applicants')+'.';
}

export function actionHint(text:string) {
  if (/\b(?:not|except|unless|cannot|only|alternative|instead|no)\b/i.test(text)) return null;
  if (/^identify (?:a |the |which )?(?:research )?group\b/i.test(text)) return 'Choose a research group that matches your interests.';
  if (/^(?:contact|send (?:your |the )?application email .{0,35}) (?:a |the )?(?:research )?group leader\b/i.test(text))
    return 'Check the group leader’s contact details and email instructions.';
  if (/^(?:send|attach|include|prepare) .{0,24}\bCV\b/i.test(text)) return 'Check the required CV format and supporting documents.';
  if (/^read (?:the )?(?:guidelines|instructions)\b/i.test(text)) return 'Read the instructions before starting your application.';
  if (/^(?:send|deliver|post) .{0,32}hard[- ]copy\b/i.test(text)) return 'Check the delivery address and prepare the hard copy.';
  return null;
}
