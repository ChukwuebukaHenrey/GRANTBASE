import type { PublicDoc } from '../../catalogue/src/index.ts';

// Fictional fixtures on reserved domains. The demo command cannot produce a release.
export const sampleTime = new Date('2031-01-08T08:00:00Z');
export const sampleDocs: PublicDoc[] = [
  {
    programme_name: 'Undergraduate Scholarship for Women Building Climate Resilience and Sustainable Food Systems in Rural Communities Across Nigeria',
    benefit: 'Tuition and a fieldwork allowance', levels: ['300L','400L'], disciplines: ['agriculture'],
  },
  { programme_name: 'Ink Award', benefit: 'Books and tuition for one year', levels: ['100L'] },
  {
    programme_name: 'Final Year Research Scholarship', benefit: 'Research materials and transport',
    levels: ['final_year'], deadline_at: '2031-01-09T15:00:00Z',
  },
  {
    programme_name: 'Global Water Scholarship', benefit: 'Tuition and return flights to Sweden',
    eligible_nationalities: ['NG','GH','KE'], levels: ['masters'], deadline_at: null, deadline_on: '2031-02-28',
  },
  {
    programme_name: 'Owerri Science Scholars', benefit: 'Lab fees and a laptop allowance',
    levels: ['200L','300L'], eligible_states: ['IM'], disciplines: ['sciences'],
  },
].map((values,i) => {
  const host = ['harvest','ink','finalist','water','owerri'][i]+'.example';
  const official_url = 'https://'+host+'/scholarships';
  return {
    cycle_id: '00000000-0000-4000-a000-00000000000'+(i+1), version_id:i+1,
    programme_slug: ['rural-scholarship','ink-award','final-year','water-scholarship','owerri-science'][i],
    org_name: 'Sample Foundation', label: '2031 intake', type: 'scholarship', summary: 'Illustrative sample for layout checks only.',
    last_checked_at:'2031-01-07T12:00:00Z', deadline_at:'2031-02-'+(11+i)+'T17:00:00Z', rolling:false, opens_at:null,
    funding_level:'partial', fee_required:false, fee_note:null, eligible_nationalities:['NG'], eligible_states:[],
    participation_mode:null, disciplines:['general'], official_url, apply_url:null, status:'published',
    evidence:['benefit','eligibility','deadline'].map(field=>({field,url:official_url,quote:'Sample evidence for '+field})),
    ...values,
  };
});
