import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {feedbackTopic} from '../../supabase/functions/automation/feedback-topic.ts';

test('explicit destinations use seeded opportunity codes, including local terms',()=>{
  const seed=readFileSync(new URL('../../db/migrations/0004_seed_taxonomy.sql',import.meta.url),'utf8')
    .split('insert into public.opp_type')[1].split('on conflict')[0];
  for (const [note,code] of [
    ['This belongs under internships, not scholarships','internship'],
    ['Please move to grants.','grant'],
    ['It’s a fellowship, not an internship.','fellowship'],
    ['Categorise this as industrial training','siwes'],
    ['Put it under SIWES','siwes'],
    ['Change category to graduate programmes','graduate_programme'],
    ['This should be a hackathon','hackathon'],
    ['This should be listed under fellowships','fellowship'],
    ['Move this to the scholarships section','scholarship'],
    ['List as an exchange programme','exchange'],
    ['File under volunteering','volunteer'],
    ['Move to boot camps','bootcamp'],
  ]) {
    assert.ok(seed.includes("('"+code+"',"));
    assert.deepEqual(feedbackTopic(note),{topic:'placement',suggestedType:code},note);
  }
});

test('do not invent a destination from a denial, a choice, a mention or a URL',()=>{
  for (const note of [
    "Don't move to grants", 'It is not a fellowship', 'Maybe put this under grants?',
    'This is an internship or a scholarship', 'Move it to SIWES and training',
    'Wrong category', 'Move under bursaries', 'This is a grant, not grants', 'Move to grants, not sure though',
    'If this is an internship, change the category.', 'The grant application cost is wrong',
    'More information at https://example.org/training?move=internship',
  ]) assert.equal(feedbackTopic(note).suggestedType,null,note);
  assert.equal(feedbackTopic('Wrong category').topic,'placement');
});

test('distinguish availability, broken pages, factual corrections and unclear notes',()=>{
  for (const [topic,notes] of Object.entries({
    closed:['This one has closed','The deadline has passed','Applications are no longer open','Registration don close',
      'Applications closed', 'They are not accepting applications'],
    broken:['Page gives a 404','Site is not working','The link no dey work','Form won’t open',
      'The form does not work','Link doesn’t open', 'The form will not submit','Page 404',
      'Apply button is broken. Move to jobs','The link redirects to a different page','It doesn’t work'],
    details:['The application fee is wrong','The organiser selected 404 students','Not open to Nigerians','The deadline is incorrect','Documents are missing'],
    other:['Thanks!','https://example.org/closed/404','This is not closed','The link is working','The link is not broken','Is the form closed?', 'It was not a broken link',''],
  })) for (const note of notes) assert.deepEqual(feedbackTopic(note),{topic,suggestedType:null},note);
});
