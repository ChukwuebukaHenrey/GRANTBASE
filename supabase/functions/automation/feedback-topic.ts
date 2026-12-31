type Feedback = {
  topic:'placement'|'broken'|'closed'|'details'|'other';
  suggestedType:string|null;
};

const categories:Record<string,RegExp>={
  scholarship:/^scholarships?$/, fellowship:/^fellowships?$/, internship:/^internships?$/,
  siwes:/^(siwes|industrial training)$/, graduate_programme:/^graduate program(me)?s?$/,
  job:/^jobs?$/, grant:/^grants?$/, competition:/^competitions?$/, hackathon:/^hackathons?$/,
  conference:/^conferences?$/, training:/^training$/, bootcamp:/^boot ?camps?$/, award:/^awards?$/,
  exchange:/^exchange( program(me)?)?s?$/, research:/^research positions?$/,
  accelerator:/^(accelerator|incubator)s?$/, volunteer:/^volunteer(s|ing)?$/,
};

// The target must fill the whole clause. A category in a URL, a question
// or a passing mention of another award is not a placement instruction.
function destination(text:string) {
  const category=(value:string)=>Object.keys(categories).find(code=>categories[code].test(
    value.replace(/^(?:an?|the) /,'').replace(/ (?:category|section)$/,'')
  ));
  const [target,contrast,...more]=text.split(/,? (?:not|instead of|rather than) /);
  const excluded=contrast && category(contrast);
  if (more.length || (contrast!==undefined && !excluded)) return null;
  const request=target.replace(/^please /,'');
  const match=/^(?:move|change|put|file|list|categori[sz]e|classify)(?: (?:this|it|category|the category))? (?:as|under|in|to) (.+)$/.exec(request)
    ?? /^(?:(?:this|it) )?belongs (?:in|under|to) (.+)$/.exec(request)
    ?? /^(?:this is|it is|it's|this should be|it should be|should be)(?: listed under| under| in)? (.+)$/.exec(request);
  const code=match && category(match[1]);
  return code && code!==excluded ? code : null;
}

function broken(text:string) {
  if (/\b(?:isn't|not) (?:a )?broken\b/.test(text)) return false;
  return /^(?:404|broken)$|\b(?:gives|returns|shows|error|http|page)(?: a)? 404\b/.test(text)
    || /\b(?:won't|doesn't|(?:will|does) not) (?:open|load|work|submit)\b/.test(text)
    || /\b(?:bad gateway|not found|not (?:working|loading|opening|submitting)|no dey work|can't (?:open|access))\b/.test(text)
    || /\b(?:redirects? to (?:a different|the wrong)|broken (?:link|page))\b/.test(text)
    || /\b(?:link|form|portal|page|site|button|url) (?:is )?(?:broken|dead|down|invalid|expired|wrong)\b/.test(text);
}

function closed(text:string) {
  if (/\b(?:not(?! accepting)|never|hasn't|isn't|maybe|if)\b|\?/.test(text)) return false;
  return /^(?:closed|expired)$|\b(?:is|has|are|have|already|applications?|registration) (?:closed|expired)\b/.test(text)
    || /\b(?:deadline (?:has )?passed|no longer (?:open|accepting)|not accepting applications|don close)\b/.test(text);
}

export function feedbackTopic(note:string):Feedback {
  const text=note.toLowerCase().replace(/https?:\/\/\S+/g,' ').replace(/’/g,"'")
    .replace(/\s+/g,' ').trim().replace(/[.!]+$/,'');
  const topic=(topic:Feedback['topic']):Feedback=>({topic,suggestedType:null});
  if (broken(text)) return topic('broken');
  if (closed(text)) return topic('closed');
  const suggestedType=destination(text);
  if (suggestedType || /\b(?:categor(?:y|ies|ise|ize)|belongs? (?:under|in)|move (?:this |it )?to|misclassified|wrong (?:type|section))\b/.test(text))
    return {topic:'placement',suggestedType};
  if (/\b(?:fees?|costs?|funding|eligib\w+|nigerians?|documents?|deadlines?|dates?|requirements?|ages?|amount|title|details?|organi[sz]er|steps?)\b/.test(text))
    return topic('details');
  return topic('other');
}
