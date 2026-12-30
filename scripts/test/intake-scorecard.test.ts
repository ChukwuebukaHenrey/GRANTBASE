import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('intake scorecard counts valid public citations and rejects unconfirmed hashes and invalid lines', t => {
  const url = 'https://examples.edu/apply';
  const doc = {
    status:'published', programme_slug:'award', official_url:url, deadline_at:'2035-01-01T14:00:00Z',
    application_guide:{route:'Online',summary:'Review the course.',watchOut:'Check the fee.',steps:[
      {text:'Choose a course.',source:'Selection',url}, {text:'Confirm your course.',source:'Confirmation',url},
    ]},
    source_lines:{eligibility:1,deadline:2},
    evidence:[{field:'fee',quote_hash:'a'.repeat(64),url},{field:'benefit',quote:'Test benefit',url}],
  };
  const dir = mkdtempSync(join(tmpdir(),'gb-scorecard-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'catalogue.json');
  for (const invalid of [false,true]) {
    if (invalid) {
      doc.source_lines.deadline = -1;
      doc.evidence[0].quote_hash = 'incomplete';
    }
    writeFileSync(file,JSON.stringify([{doc}]));
    const run = spawnSync(process.execPath,[fileURLToPath(new URL('../intake-scorecard.ts',import.meta.url)),file],{encoding:'utf8'});
    assert.equal(run.status,invalid ? 1 : 0,run.stderr);
    assert.deepEqual(JSON.parse(run.stdout),{
      published:1,withGuides:1,steps:2,fieldGroups:4,missingCitations:invalid ? 2 : 0,review:[],
    });
  }
});
