/** Editorial guides tied to the published version and its zero-based evidence indices. */
export const verifiedGuides: Record<string, {
  version: number;
  fingerprint: string;
  audience: { text: string; evidence: number[] } | null;
  route: string;
  summary: string;
  watchOut: string;
  steps: Array<{ text: string; evidence: number }>;
  preparation?: Array<{ text: string; evidence: number }>;
  documents?: Array<{ text: string; evidence: number }>;
  beforeFunding?: Array<{ text: string; evidence: number }>;
}> = {
  'vienna-biocenter-talents-for-future': {
    audience: { text: 'Students in eligible countries including Nigeria with limited access to research. Complete two years by 31 May 2027 and stay enrolled at the start.', evidence: [1, 2, 3, 5] },
    fingerprint: 'fXWTxKxmjAD0gK7O01BWiHiYJDvV3bdCqf27ZnJ8KlY',
    version: 1,
    route: 'Vienna BioCenter online application',
    summary: 'Check your university and research experience against the eligibility rules before opening the online application.',
    watchOut: 'You need to attend the entire programme from 1 June to 31 August 2027. There is no application fee.',
    steps: [
      { text: 'Confirm that you will have completed two full university years by 31 May and will still be enrolled when training starts.', evidence: 5 },
      { text: 'Check that your university has limited access to research facilities or international research networks.', evidence: 1 },
      { text: 'Submit through Vienna BioCenter’s online system by 11 pm WAT on 11 January 2027.', evidence: 0 },
    ],
    preparation: [
      { text: 'Review any internships, summer schools or lab placements you have already done. The programme looks for applicants with little or no prior access to those opportunities.', evidence: 2 },
    ],
  },
  'world-press-photo-contest': {
    audience: { text: 'Professional photojournalists and documentary photographers with dated proof of their professional status.', evidence: [1, 2] },
    fingerprint: 'fdBHIryinKo2GPM7Wof6yvlTr9r33mJv-JBjwZnj3rw',
    version: 2,
    route: 'Picter via World Press Photo',
    summary: 'Prepare proof of your professional status before entering through the organiser’s Picter route.',
    watchOut: 'Entry is free and is open to professional photojournalists and documentary photographers.',
    steps: [
      { text: 'Prepare a dated document that confirms your current professional status.', evidence: 2 },
      { text: 'Complete your contest entry by 1 pm WAT on 13 January 2027.', evidence: 0 },
    ],
    preparation: [
      { text: 'Check that the date on your proof is legible and still reflects your professional status.', evidence: 2 },
    ],
    documents: [
      { text: 'A document with a valid date that confirms your current professional status.', evidence: 2 },
    ],
  },
  'cern-openlab-summer-student-programme': {
    audience: { text: 'Full-time computing or related students with six semesters completed by summer. Prior CERN participation can disqualify you.', evidence: [2, 3, 4, 5] },
    fingerprint: '2ZJ9FfVfm4Lb8lGlXfpC5bjuwBu2cZp0S3zjg-PQugE',
    version: 4,
    route: 'CERN’s vacancy for the 2027 Openlab intake',
    summary: 'Read the Openlab vacancy and establish your academic eligibility before submitting an application.',
    watchOut: 'Previous CERN summer students and applicants who worked at CERN for over three months are excluded. The application fee is unconfirmed.',
    steps: [
      { text: 'Check that you will have completed at least six semesters of full-time university study in the required field by the start of summer.', evidence: 4 },
      { text: 'Check that your institution will keep you enrolled full-time throughout the placement.', evidence: 2 },
      { text: 'Submit for the CERN Openlab vacancy before 11:59 pm WAT on 21 January 2027.', evidence: 0 },
    ],
    preparation: [
      { text: 'Count your completed semesters and check the enrolment dates for your next term against the placement dates.', evidence: 4 },
    ],
  },
  'mext-nigeria-teacher-training': {
    audience: { text: 'Teachers generally born on or after 2 April 1992 who will have at least five years of teaching experience by 1 October 2027.', evidence: [1, 2] },
    fingerprint: 'RIpFmgpoSdmrYA9cFUM9FJAJgbaPYz9cRuji0FqIrrs',
    version: 5,
    route: 'Paper submission to the Embassy of Japan in Abuja',
    summary: 'Use the embassy’s 2027 Teacher Training notice for the application instructions. Submit the hard copy in person or by post.',
    watchOut: 'Allow time for the hard copy to reach the embassy before the cutoff. Check the current costs with the embassy.',
    steps: [
      { text: 'Open the Embassy of Japan in Nigeria’s 2027 Teacher Training notice for the current application instructions.', evidence: 0 },
      { text: 'Check that you will have at least five years of teaching experience by 1 October 2027.', evidence: 2 },
      { text: 'Address your submission to the embassy at 9 Bobo Street, off Gana Street, Maitama, Abuja.', evidence: 5 },
      { text: 'Get the submission to the embassy by noon WAT on Thursday 14 January 2027.', evidence: 4 },
    ],
    preparation: [
      { text: 'List your periods of teaching and add them up to see whether you reach five years by 1 October 2027.', evidence: 2 },
    ],
  },
  'nnpc-totalenergies-international-scholarship': {
    audience: { text: 'Nigerian graduates who completed NYSC and earned at least a second-class upper degree within the past five years.', evidence: [2, 3, 4] },
    fingerprint: 'AO1ULFu7Cx7jl7Y6PvHcfQlwZLFWI5tKSlKHKPZNFRk',
    version: 8,
    route: 'TotalEnergies’ Nigerian scholarship portal',
    summary: 'Use the international scholarship listing on the TotalEnergies portal after checking your degree and NYSC eligibility.',
    watchOut: 'The application is free. The portal gives a closing date and leaves the time unstated.',
    steps: [
      { text: 'Check that you earned a university degree with at least a Second Class Upper within the last five years.', evidence: 3 },
      { text: 'Confirm that you have completed NYSC before applying.', evidence: 4 },
      { text: 'Use the TotalEnergies scholarship portal and submit by 31 January 2027. The closing time is unstated.', evidence: 0 },
    ],
    preparation: [
      { text: 'Have your degree award date and classification handy so you can compare both with the scholarship rules.', evidence: 3 },
    ],
  },
  'cosmo-hacks': {
    audience: { text: 'Students worldwide in the school division (ages 13 to 18) or the university division (undergraduate to PhD).', evidence: [0, 1] },
    fingerprint: 'DMaxzYYQrgRf9XCvp2npnEGAotpaioDYX9Xtc3Zdcpo',
    version: 10,
    route: 'Devpost via the Cosmo Hacks organiser',
    summary: 'Choose your division, register through the organiser and plan a project demo before the shared registration and submission cutoff.',
    watchOut: 'Participation is free. The Kensington hardware prize requires a U.S. shipping address.',
    steps: [
      { text: 'Enter solo or form a team of up to four people in the same division.', evidence: 2 },
      { text: 'Prepare a public GitHub repository and a two- to three-minute video showing how your project works.', evidence: 8 },
      { text: 'State your division at the start of the demo to stay eligible for prizes.', evidence: 6 },
      { text: 'Finish registration and submission by 11 pm WAT on 18 January 2027.', evidence: 3 },
    ],
    preparation: [
      { text: 'Put your division in the opening line of the demo script so the judges can identify it right away.', evidence: 6 },
    ],
    documents: [
      { text: 'A public GitHub repository containing the project code and a demo video lasting two to three minutes.', evidence: 8 },
    ],
  },
  'checkpoint-01-games-for-good': {
    audience: { text: 'Young people aged 13 to 18 anywhere in the world. This event runs online.', evidence: [0, 2] },
    fingerprint: '1jEHmejOsS0ZGLIgQgVE6W620fPPGHIzk0RD-gqQTxs',
    version: 11,
    route: 'Devpost via the Checkpoint organiser',
    summary: 'Use the organiser’s event link for the Devpost rules and submission. Kickoff is at 1 pm WAT on 8 January, two days before submissions close.',
    watchOut: 'The online jam is free and open worldwide to ages 13–18.',
    steps: [
      { text: 'Read the event rules on Devpost through the organiser’s link.', evidence: 12 },
      { text: 'Complete registration before the event kicks off.', evidence: 3 },
      { text: 'Wait until kickoff before creating code, assets or builds.', evidence: 10 },
      { text: 'Submit the project by 1 pm WAT on 10 January 2027.', evidence: 7 },
    ],
    preparation: [
      { text: 'Plan enough time after kickoff to create the code, artwork and build. Starting any of them early breaks the rules.', evidence: 10 },
    ],
  },
  'gates-cambridge-january': {
    audience: { text: 'Non-UK citizens applying for an eligible Cambridge PhD, full-time MLitt or qualifying one-year postgraduate course.', evidence: [2, 3] },
    fingerprint: '27a_GUvyweckML2SK548E3xl_I4rGNQnd5dIA23hT2E',
    version: 14,
    route: 'Funding section of the Cambridge course application',
    summary: 'Start by checking your course in the Cambridge Course Directory. The January date applies only to courses using that funding round.',
    watchOut: 'The January cutoff is 12:59 am WAT on 7 January 2027. Check the admissions charge and waiver rules for your course.',
    steps: [
      { text: 'Look up your course in the Course Directory to identify its funding deadline.', evidence: 0 },
      { text: 'Complete the course application, funding sections and references by the earlier of the course application and funding deadlines.', evidence: 1 },
    ],
    preparation: [
      { text: 'Give your referees the earlier deadline if your course application closes before its funding round.', evidence: 1 },
    ],
    documents: [
      { text: 'References must be complete alongside the course application and funding sections.', evidence: 1 },
    ],
  },
  'desy-summer-student-programme': {
    audience: { text: 'Students in physics, related sciences or computing who will have studied full-time for three years by summer and stay enrolled throughout.', evidence: [1, 2] },
    fingerprint: 'Sc11EwU64LsPbsTe83eoYSmr7fFkxtmShT2zAIlQbQg',
    version: 15,
    route: 'DESY Summer Student Programme application',
    summary: 'Check whether your degree stage and enrolment fit the programme, then use the 2027 application on the DESY site.',
    watchOut: 'The 31 January cutoff has no stated time. Check application costs and how much travel reimbursement you can receive.',
    steps: [
      { text: 'Check that you will have finished at least three years of full-time university study in physics, a related natural science or computing by summer 2027.', evidence: 1 },
      { text: 'Confirm that you can participate for the full programme, from 20 July to 9 September 2027.', evidence: 5 },
      { text: 'Submit for the 2027 intake by 31 January 2027. The closing time is unstated.', evidence: 0 },
    ],
    preparation: [
      { text: 'Check with your university whether your enrolment will cover the whole summer placement.', evidence: 2 },
    ],
  },
  'kaust-visiting-student-research': {
    audience: { text: 'Undergraduates in year three or above and master’s students. You need a GPA equivalent to 3.5/4 and proof of English proficiency.', evidence: [1] },
    fingerprint: 'H55Eh_81PtQDrfh1VwlxGTBDcHMIe0anbyOC7YpX5fg',
    version: 17,
    route: 'KAUST faculty-project application',
    summary: 'Choose a faculty project and apply for a two- to six-month placement. Applications run year-round.',
    watchOut: 'KAUST charges no application fee. Current PhD candidates, KAUST students and KAUST alumni are excluded.',
    steps: [
      { text: 'Check your study level and GPA against the entry rules, and prepare evidence of English proficiency.', evidence: 1 },
      { text: 'Plan for a placement of two to six months.', evidence: 7 },
      { text: 'Submit one KAUST application at a time.', evidence: 8 },
    ],
    preparation: [
      { text: 'Check your academic calendar for a continuous period of two to six months when you could take up a placement.', evidence: 7 },
    ],
    documents: [
      { text: 'Evidence of English proficiency.', evidence: 1 },
    ],
  },
  'ista-scientific-internships': {
    audience: { text: 'Students and recent graduates in science, maths, computing or a related field. You cannot have another job or other funding during the internship.', evidence: [1, 2, 3] },
    fingerprint: 'yjR1HPardKUy1yzmTE4rke4MWb1CWzC39lTApUu9b9k',
    version: 18,
    route: 'Email the ISTA group leader or staff scientist',
    summary: 'Choose a group that matches your research interests. Prepare a PDF CV, your motivation and proposed dates for the email.',
    watchOut: 'ISTA charges no application fee and provides no travel or relocation support for interns.',
    steps: [
      { text: 'Work back at least four months from your proposed start date, as ISTA recommends.', evidence: 8 },
      { text: 'Email the group leader or staff scientist directly.', evidence: 9 },
      { text: 'Check that you can take the placement without other employment or funding.', evidence: 2 },
    ],
    preparation: [
      { text: 'Put your preferred start date on a calendar and mark the recommended application date four months earlier.', evidence: 8 },
    ],
  },
  'notion-education-individual': {
    audience: { text: 'Students at accredited institutions in the World Higher Education Database. Use your school email as your primary Notion address.', evidence: [1, 3] },
    fingerprint: 'izH-k5eHqF5qEdHGTCpPny8gOHY0dT-8V5gFCInnxNI',
    version: 19,
    route: 'Notion web or desktop account',
    summary: 'Upgrade one workspace through your Notion account using an eligible school email.',
    watchOut: 'The free offer is for a one-member workspace. Each school email can claim it once.',
    steps: [
      { text: 'Check that your institution is listed in the World Higher Education Database.', evidence: 1 },
      { text: 'Make your school email the main address on your Notion account.', evidence: 3 },
      { text: 'Open Notion in a browser or the desktop app to upgrade.', evidence: 9 },
      { text: 'Select “Get free education plan”.', evidence: 10 },
      { text: 'Verify your student status with your school email once a year to keep the plan.', evidence: 8 },
    ],
    preparation: [
      { text: 'Check your Notion account settings to see which email address is currently primary.', evidence: 3 },
    ],
  },
  'syntax-hacks-2026': {
    audience: { text: 'Secondary school and university students aged 13 or over, subject to the standard Devpost exclusions.', evidence: [0] },
    fingerprint: '_-pjiavyBY_5URAZdnmInzVO62imQdxO4nqyFXFSD2M',
    version: 22,
    route: 'Devpost via the Syntax Hacks organiser',
    summary: 'Choose whether to build solo or form a team. Register and prepare your submission for the same cutoff.',
    watchOut: 'Entry is free and online. Standard Devpost eligibility exceptions apply.',
    steps: [
      { text: 'Enter solo or bring together a team of up to four participants.', evidence: 5 },
      { text: 'Register by 11 pm WAT on 17 January 2027.', evidence: 1 },
      { text: 'Build during the event and credit any code, assets or libraries you use from others.', evidence: 9 },
      { text: 'Add the project description, website or live demo link and public repository with a README to the Devpost submission.', evidence: 6 },
    ],
    preparation: [
      { text: 'Keep a running record of third-party code, assets and libraries during the hackathon so you can credit them in your entry.', evidence: 9 },
    ],
    documents: [
      { text: 'A project description, a website or live demo link, and a public code repository with a README.', evidence: 6 },
    ],
  },
  'rockefeller-surf': {
    audience: { text: 'Undergraduates at the equivalent of second or third year. International applicants can take part.', evidence: [1, 2] },
    fingerprint: 'y9o8cc27KOD37IVs6F9zDXruep_lrZkZ6eg7lhSAF2c',
    version: 24,
    route: 'Rockefeller University’s SURF online application',
    summary: 'Check that your year of study fits the programme and that you can spend the full placement in New York.',
    watchOut: 'The university does not state the application charge or a closing time. Check travel and visa costs separately.',
    steps: [
      { text: 'Confirm that your current year is equivalent to the second or third year of a U.S. undergraduate degree.', evidence: 1 },
      { text: 'Check that you can attend from 7 June to 13 August 2027.', evidence: 5 },
      { text: 'Start the summer 2027 online application on the Rockefeller SURF page.', evidence: 4 },
      { text: 'Submit by 1 February 2027. The closing time is unstated.', evidence: 0 },
    ],
    preparation: [
      { text: 'Compare the summer placement dates with your university calendar to spot any exams or classes that overlap.', evidence: 5 },
    ],
  },
  'thiel-fellowship': {
    audience: { text: 'Applicants aged 22 or younger who have no university degree and can show progress on a project. Students must leave school to accept.', evidence: [2, 3, 4] },
    fingerprint: 'qu6k2cJW-Ra_3RBCJvENqYGgWD3ZTQsXUQU5SxJ0Q4w',
    version: 25,
    route: 'Thiel Fellowship year-round application',
    summary: 'Gather evidence of progress on your project before applying. Enrolled students can apply while continuing their studies.',
    watchOut: 'You must leave school if selected and you decide to accept the fellowship. The FAQ does not state a fee.',
    steps: [
      { text: 'Confirm that you are 22 or younger and have yet to earn a university degree.', evidence: 2 },
      { text: 'Prepare examples that show tangible progress toward a specific project goal.', evidence: 4 },
      { text: 'Decide whether you could leave school if offered the fellowship before accepting it.', evidence: 3 },
    ],
    preparation: [
      { text: 'Make a short list of what you have already achieved toward your project goal, with a concrete example for each achievement.', evidence: 4 },
    ],
    beforeFunding: [
      { text: 'If you are enrolled and choose to accept the fellowship after selection, you must leave school.', evidence: 3 },
    ],
  },
  'bridport-prize-short-story': {
    audience: { text: 'Writers from any country who are at least 16 years old.', evidence: [1] },
    fingerprint: 'eMdolW63g6wXQroFAytUxvmEUkqV-DFsNzDWnhDC5ms',
    version: 29,
    route: 'Bridport Prize short-story competition',
    summary: 'Use the short-story competition page for the rules and entry. Budget for the per-story entry fee.',
    watchOut: 'The organiser charges £15 for each short story you enter.',
    steps: [
      { text: 'Confirm that you meet the minimum age of 16 before entering.', evidence: 1 },
      { text: 'Allow £15 for each short story you intend to enter.', evidence: 4 },
      { text: 'Complete your contest entry by 11:59 pm WAT on 31 May 2027.', evidence: 0 },
    ],
    preparation: [
      { text: 'Choose how many stories to enter and calculate your total entry cost at £15 per story.', evidence: 4 },
    ],
  },
  'bristol-think-big-scholarships': {
    audience: { text: 'Overseas fee payers who have applied for a qualifying undergraduate or master’s course at Bristol. An offer can follow later.', evidence: [2, 3] },
    fingerprint: 'eZ_iiA8yYFarj9MV79XNFvJFaWqkqKm_KPOxq7IN9hU',
    version: 31,
    route: 'Bristol course application, then the Think Big form',
    summary: 'Apply to an eligible Bristol course first. You can then submit the scholarship form while you wait for your admission decision.',
    watchOut: 'Check the course’s admission charges. This is a tuition award, so budget for living costs and any remaining tuition.',
    steps: [
      { text: 'Apply for an eligible undergraduate or master’s course with overseas fee status.', evidence: 2 },
      { text: 'Complete one scholarship form to be considered for the international awards you qualify for.', evidence: 5 },
      { text: 'Submit the scholarship form by 2 pm WAT on 19 March 2027.', evidence: 1 },
      { text: 'Make sure you receive your offer of admission before 8 April 2027.', evidence: 4 },
    ],
    preparation: [
      { text: 'Set a reminder to complete the scholarship form while you are waiting for Bristol’s admission decision.', evidence: 3 },
    ],
    beforeFunding: [
      { text: 'You must have a Bristol offer of admission before 8 April 2027, even if you submit the scholarship form first.', evidence: 4 },
    ],
  },
  'diamond-challenge-high-school-entrepreneurs': {
    audience: { text: 'Teams of two to four secondary students aged 14 to 18 at the deadline, with an adviser aged 21 or older.', evidence: [3] },
    fingerprint: '0Du6vyGAPuuBAPhj8RZ4NnJJx22aoFqXmx-5HTqH0HA',
    version: 32,
    route: 'Diamond Challenge team entry',
    summary: 'Build an eligible team with an adult adviser, then check whether an in-person pitch or a recorded pitch works for your team.',
    watchOut: 'The reviewed page does not state an application fee.',
    steps: [
      { text: 'Form a team of two to four secondary school students aged 14–18 at the deadline and recruit an adviser aged at least 21.', evidence: 3 },
      { text: 'Check whether Abeokuta or Bayelsa is a practical pitch location for your team.', evidence: 4 },
      { text: 'Submit your team entry by 11 pm WAT on 14 January 2027.', evidence: 1 },
    ],
    preparation: [
      { text: 'Check each student’s age on the submission deadline and confirm your adviser’s eligibility before settling on your team.', evidence: 3 },
    ],
  },
  'drk-social-enterprise-funding': {
    audience: { text: 'Organisations operating in Africa, Europe, India or the United States. Check the foundation’s other funding requirements.', evidence: [1] },
    fingerprint: 'DywWnoBBNxOScc5WFlgf5dQp6yaCNL7c8WviDb2kGBo',
    version: 33,
    route: 'DRK Foundation’s rolling application',
    summary: 'Start by checking where your organisation operates and whether DRK’s funding model suits it.',
    watchOut: 'The saved notice does not confirm the application fee, the required documents or when DRK will respond.',
    steps: [
      { text: 'Check that your organisation operates in Africa, Europe, India or the United States.', evidence: 1 },
      { text: 'Check whether a grant or investment released over three years fits your organisation’s plans.', evidence: 2 },
      { text: 'Use the foundation’s application page when ready. DRK accepts applications year-round.', evidence: 0 },
    ],
    preparation: [
      { text: 'Map out what your organisation would need over three years and compare it with DRK’s usual funding in instalments.', evidence: 2 },
    ],
  },
  'emai-artificial-intelligence-tuition-waiver': {
    audience: { text: 'Applicants with at least 180 ECTS in a qualifying technical field. Check the separate maths, programming and computing credit minimums.', evidence: [3, 4, 5, 6] },
    fingerprint: 'G5zOKDMuIrGaz10PUCmaoQCGKZxGPqx-Ld07fuSP7Gg',
    version: 34,
    route: 'UPF admissions for the EMAI tuition waiver',
    summary: 'Check your degree and transcript against the eligibility rules before applying to the tuition-waiver round.',
    watchOut: 'Two of the tuition waivers are for non-EU students. The 2027–29 intake has no Erasmus Mundus Scholarships. Check application charges and budget for living costs.',
    steps: [
      { text: 'Check that your degree carries at least 180 ECTS in a field listed by EMAI.', evidence: 3 },
      { text: 'Check your transcript for at least 12 ECTS of mathematics courses.', evidence: 4 },
      { text: 'Check your transcript for at least 12 ECTS of programming courses.', evidence: 5 },
      { text: 'Check your transcript for at least 12 ECTS in computer science or computer engineering.', evidence: 6 },
      { text: 'Submit for the tuition-waiver round by 11:59 pm WAT on 2 February 2027.', evidence: 0 },
    ],
    preparation: [
      { text: 'Have your transcript to hand when you compare your degree subject and total credits with the programme requirements.', evidence: 3 },
    ],
  },
  'embo-postdoctoral-fellowships': {
    audience: { text: 'PhD holders moving countries for research. Check the two-year limit after your PhD and the first-author publication requirement.', evidence: [2, 3, 4, 5] },
    fingerprint: '9fJYn7cCfnoONQGdn6BjlhElJpHZf3-u_I2ImeAF9Eg',
    version: 35,
    route: 'EMBO fellowship application with a host laboratory',
    summary: 'Check that your move and your publication record qualify before committing to a host laboratory.',
    watchOut: 'EMBO stops accepting repeat applications after the 22 January round. The application charge is unconfirmed.',
    steps: [
      { text: 'Choose a host that requires you to move to a different country.', evidence: 2 },
      { text: 'If you already live in your intended host country, check that you have lived there for less than six months when you submit.', evidence: 6 },
      { text: 'Check that you have an accepted or published first-author research paper in an international peer-reviewed journal.', evidence: 4 },
      { text: 'If you are relying on a preprint, check that it is refereed and lists you as first author.', evidence: 5 },
      { text: 'Submit by 2 pm WAT on 22 January 2027 for this round.', evidence: 1 },
    ],
    preparation: [
      { text: 'Find the date your PhD was awarded so you can check the two-year application limit.', evidence: 3 },
      { text: 'Check whether your first-author paper has already been accepted or published in an international peer-reviewed journal.', evidence: 4 },
      { text: 'If you rely on a preprint instead, verify that it is refereed and lists you as first author.', evidence: 5 },
    ],
  },
  'europubhealth-erasmus-mundus-scholarship': {
    audience: { text: 'Graduates with a bachelor’s degree worth 180 ECTS or equivalent who meet the language requirements. Previous EMJM scholars are excluded.', evidence: [2, 3, 5, 7] },
    fingerprint: '_u5_v5-2QViqiSFIx2KHZOUs7d_aDiyc8WxlAjZY4w4',
    version: 37,
    route: 'eMundus through Europubhealth+',
    summary: 'Choose your study countries, check the language rules and complete the English-language application in eMundus.',
    watchOut: 'Past Erasmus Mundus Joint Masters scholarship holders are ineligible for another award. Application charges are unconfirmed.',
    steps: [
      { text: 'Choose two different study countries. Each must be outside your country of residence at enrolment.', evidence: 4 },
      { text: 'Check the accepted language test, date and result for your chosen pathway.', evidence: 5 },
      { text: 'Fill out the eMundus application in English and upload all supporting documents.', evidence: 6 },
      { text: 'Submit before 1 pm WAT on 8 January 2027 for scholarship consideration.', evidence: 0 },
    ],
    preparation: [
      { text: 'Compare any language result you already have with the required test type, date and score for your pathway.', evidence: 5 },
    ],
    documents: [
      { text: 'Upload all supporting documents in eMundus with the application, which must be completed in English.', evidence: 6 },
    ],
  },
  'eui-economics-phd-italian-government-grants': {
    audience: { text: 'Nigerians are among the eligible nationalities. Applicants who also hold citizenship of an EU country cannot receive this scholarship.', evidence: [3, 4] },
    fingerprint: 'oP4FCM8F437PZO-pPU2NeGHODvO-LGjetq2Mb5mcnZY',
    version: 39,
    route: 'EUI PhD application with the Grants for Foreigners option',
    summary: 'Apply for the Economics PhD and use the Italian government funding option that lists NGA for Nigeria.',
    watchOut: 'Nigerian applicants who also hold EU citizenship are ineligible for this award. The PhD requires residence in Florence.',
    steps: [
      { text: 'Select the Grants for Foreigners option that includes NGA in EUI’s funding form.', evidence: 5 },
      { text: 'Arrange for your references to be submitted by 15 January 2027, the same date as the application cutoff.', evidence: 1 },
      { text: 'Submit your Economics PhD application by 2 pm WAT on 15 January 2027.', evidence: 0 },
    ],
    preparation: [
      { text: 'Contact your referees early so they can plan for the same submission date as your application.', evidence: 1 },
    ],
    documents: [
      { text: 'References are due on the same date as the application.', evidence: 1 },
    ],
  },
  'femi-bewaji-undergraduate-scholarship': {
    audience: { text: 'Nigerians aged 15 to 24 living in Nigeria, already studying at a public university. Check the financial need and 3.0/4 CGPA rules.', evidence: [0, 1, 2, 7, 9] },
    fingerprint: 'ClTXVamn4_xsvllAI8dteiuglorqPswst5e5vWEK-wI',
    version: 40,
    route: 'Femi Bewaji Foundation’s undergraduate scholarship',
    summary: 'Prepare your current academic result and one of the foundation’s accepted proofs of financial need.',
    watchOut: 'The award is for continuing students at public universities. Newly enrolled university students are ineligible. The deadline has no stated time.',
    steps: [
      { text: 'Use your latest academic result to show at least a 3.0 CGPA on a 4.0 scale or its equivalent.', evidence: 2 },
      { text: 'Gather an accepted proof of financial need, such as a letter from your university bursar or a payslip or bank statement showing household income below ₦3 million per year.', evidence: 9 },
      { text: 'Submit to the foundation by 8 January 2027. The closing time is unstated.', evidence: 8 },
    ],
    preparation: [
      { text: 'Work out which accepted proof of financial need you can obtain in time. The foundation accepts several forms of evidence.', evidence: 9 },
    ],
    documents: [
      { text: 'Your most recent academic result showing a CGPA of at least 3.0 out of 4.0 or its equivalent.', evidence: 2 },
      { text: 'One accepted proof of financial need. For example, you can use a university bursar’s letter or a payslip or bank statement showing household income below ₦3 million per year.', evidence: 9 },
    ],
  },
  'hansen-leadership-institute': {
    audience: { text: 'Applicants aged 20 to 25 on 1 July 2027 with at least a year of university study. If no longer enrolled, you must have graduated in 2025 or 2026.', evidence: [2, 3, 4] },
    fingerprint: 'uR5BiXhERY1t8lclWfR48v_5HIOlsBoaSTKxJLLaQ4o',
    version: 41,
    route: 'Hansen’s international applicant route',
    summary: 'Gather references early. They are due with the rest of the international application.',
    watchOut: 'Funding covers international flights, room, board and programme costs. Budget for your passport and spending money.',
    steps: [
      { text: 'Confirm that you will be between 20 and 25 on 1 July 2027.', evidence: 2 },
      { text: 'If you are no longer enrolled, check that you graduated in 2025 or 2026.', evidence: 4 },
      { text: 'Submit the international application and have all references in by 8:55 am WAT on 16 January 2027.', evidence: 0 },
    ],
    preparation: [
      { text: 'Set a reminder to check whether your references have arrived before the international deadline.', evidence: 0 },
    ],
    documents: [
      { text: 'References are due by the international deadline, along with the rest of your application materials.', evidence: 0 },
    ],
  },
  'gem-geoinformation-erasmus-mundus': {
    audience: { text: 'Applicants with a relevant first or upper second-class degree or equivalent. Final-year students can apply. Check the university ranking rule.', evidence: [3, 4, 5, 7] },
    fingerprint: '2ztUfp1jTqQnbqF9bCQ43ZOMLYLPU3OmETU_Ni1E704',
    version: 43,
    route: 'GEM Consortium’s application portal',
    summary: 'Check how GEM assesses your degree and eligibility, then apply through the programme portal.',
    watchOut: 'The application is free. Applicants who are not invited to interview can still be considered for admission but are ineligible for the scholarship.',
    steps: [
      { text: 'Check that your bachelor’s reaches a First or Upper Second or an internationally recognised equivalent.', evidence: 3 },
      { text: 'Check that your university meets GEM’s top-10,000 Webometrics requirement.', evidence: 4 },
      { text: 'Submit through the GEM portal by 11:59 pm WAT on 15 January 2027.', evidence: 0 },
      { text: 'Check whether you receive an interview invitation, which is required to remain eligible for the scholarship.', evidence: 8 },
    ],
    preparation: [
      { text: 'Look up your university’s entry in the Webometrics Ranking of World Universities so you can check its rank.', evidence: 4 },
    ],
    beforeFunding: [
      { text: 'You need an interview invitation to stay eligible for the scholarship. Admission may still be possible without one.', evidence: 8 },
    ],
  },
  'idea-wild-conservation-equipment-grants': {
    audience: { text: 'Conservationists working in the Global South, especially those in areas with limited resources or high biodiversity.', evidence: [2] },
    fingerprint: 'mIC0pwiULrzGrZW8txRuZM14U3kmcavABzZStwOoSAg',
    version: 47,
    route: 'IDEA WILD equipment grant application',
    summary: 'Read the application guidelines, plan your equipment request and identify a U.S. contact who can receive it.',
    watchOut: 'Applications are rolling while the intake is open. The reviewed page does not state an application fee.',
    steps: [
      { text: 'Read the Application Guidelines and FAQs before creating an application.', evidence: 1 },
      { text: 'Check the programme guidance on keeping project costs below US$1,500.', evidence: 4 },
      { text: 'Identify a U.S. contact who can receive and deliver the equipment.', evidence: 5 },
    ],
    preparation: [
      { text: 'Price the equipment you need and compare the project total with the programme’s US$1,500 guidance.', evidence: 4 },
    ],
  },
  'ista-funded-phd': {
    audience: { text: 'Science graduates and final-year students. An HND alone does not qualify. Check the expected top 15% grade standard for Nigeria.', evidence: [4, 5, 6, 7] },
    fingerprint: 'jKVqQkACeciJfSgfTSJ643tZuQY-g7XaKEOrMUuBeW4',
    version: 48,
    route: 'ISTA PhD application portal and referee submissions',
    summary: 'Use the PhD portal for your application and give referees their separate January deadline.',
    watchOut: 'ISTA does not accept an HND as a bachelor’s equivalent. The FAQ says it expects applicants from Nigeria to rank in the top 15%.',
    steps: [
      { text: 'Check whether your science bachelor’s or master’s degree meets the requirements.', evidence: 4 },
      { text: 'Submit your application by 3 pm WAT on 8 January 2027.', evidence: 0 },
      { text: 'Ask referees to submit their recommendation letters by 11:59 pm WAT on 12 January 2027.', evidence: 2 },
    ],
    preparation: [
      { text: 'Give referees their own January deadline when you ask for a recommendation.', evidence: 2 },
    ],
    documents: [
      { text: 'Letters of recommendation submitted by your referees.', evidence: 2 },
    ],
  },
  'intermaths-erasmus-mundus': {
    audience: { text: 'Graduates in mathematics, applied mathematics, physics or engineering. Previous Erasmus Mundus Joint Master scholarship holders are excluded.', evidence: [2, 3, 4] },
    fingerprint: 'PJdoN5iqipCVvANYZXJqHTh_Jv4hzMUFbXNq5998oGo',
    version: 50,
    route: 'InterMaths degree application for scholarship consideration',
    summary: 'Use the degree application for scholarship consideration and give your referees their separate cutoff.',
    watchOut: 'There is no application fee. A previous Erasmus Mundus Joint Masters scholarship makes you ineligible for another award.',
    steps: [
      { text: 'Check your bachelor’s against the listed fields, including mathematics, physics and engineering.', evidence: 3 },
      { text: 'Use the degree application to be considered for funding. InterMaths requires no separate scholarship application.', evidence: 8 },
      { text: 'Submit by 1 pm WAT on 17 February 2027 and ask referees to respond by 1 pm WAT on 3 March 2027.', evidence: 1 },
    ],
    preparation: [
      { text: 'Tell referees their March deadline when you make the request, so they can work to their own cutoff.', evidence: 1 },
    ],
  },
  'manchester-global-futures-nigeria-masters': {
    audience: { text: 'Self-funded overseas students based in Nigeria who studied for their bachelor’s in Africa. Check course and study mode exclusions.', evidence: [2, 3, 4, 5] },
    fingerprint: 'qI6SS2kTLeCbcDEL-Q385CCWG3PzNcBJL-Q-uQ5i8rE',
    version: 51,
    route: 'Manchester course offer, then an emailed form',
    summary: 'An unconditional offer for a qualifying full-time master’s must come first. Manchester emails the scholarship form to eligible offer-holders.',
    watchOut: 'You must be self-funded. Check the course’s admission charges and exclusions, including MBA and MPhil programmes.',
    steps: [
      { text: 'Check that you qualify as an international fee-paying student domiciled in Nigeria or another listed country.', evidence: 2 },
      { text: 'Apply to a qualifying full-time master’s and obtain an unconditional offer.', evidence: 0 },
      { text: 'Once you qualify, look for the scholarship form in the email from Manchester.', evidence: 1 },
      { text: 'Submit the online scholarship form by 20 April 2027. Manchester does not state a closing time in the notice.', evidence: 0 },
    ],
    preparation: [
      { text: 'You need an unconditional offer for a full-time Manchester master’s before submitting the scholarship form.', evidence: 0 },
      { text: 'Check your master’s course is eligible before applying. The award excludes MBA and MPhil programmes and requires you to be self-funded.', evidence: 3 },
    ],
  },
  'nottingham-developing-solutions-masters': {
    audience: { text: 'Overseas fee payers based in eligible countries including Nigeria with a full-time master’s offer for September 2027 in a qualifying faculty.', evidence: [3, 4, 5] },
    fingerprint: 'JrtCHr2_oBVGgc51w6GVy2zMyMaLyBAzQ7GbtMZ7SvQ',
    version: 53,
    route: 'Nottingham course offer, then scholarship portal or email',
    summary: 'Get a qualifying master’s offer before applying for funding. The route depends on whether you hold an MRes offer.',
    watchOut: 'The tuition award covers 50% or 100%. Nottingham may require an admission fee for your course.',
    steps: [
      { text: 'Obtain an offer for a qualifying full-time master’s or MRes starting in September 2027.', evidence: 4 },
      { text: 'For a master’s other than an MRes, use the scholarships section of Nottingham’s application system after receiving your offer.', evidence: 1 },
      { text: 'If your offer is for an MRes, email Nottingham’s scholarships team using the details on the scholarship page.', evidence: 2 },
      { text: 'Apply for the scholarship by 14 April 2027. The closing time is unstated.', evidence: 0 },
    ],
    preparation: [
      { text: 'You need an offer for a full-time master’s or MRes starting in September 2027 before applying for the scholarship.', evidence: 4 },
      { text: 'Look up which faculty runs your chosen course and compare it with the list of eligible faculties.', evidence: 5 },
    ],
  },
  'mundus-journalism-erasmus-mundus': {
    audience: { text: 'Graduates or final-year students with a relevant degree path, above-average results and at least three months of full-time work in journalism.', evidence: [3, 4, 5, 6] },
    fingerprint: 'phtw7ENlEPzNugPnYUDt_2w4oxz74CFK-R0X8xiieRw',
    version: 54,
    route: 'Mundus Journalism’s admissions application',
    summary: 'Check your degree, journalism experience and English proficiency before applying for the Erasmus Mundus intake.',
    watchOut: 'The consortium expects 10–15 Erasmus Mundus Scholarships for 2027–29. It has not confirmed application charges in the saved evidence.',
    steps: [
      { text: 'Check that you have at least three months of full-time journalism experience or the equivalent.', evidence: 6 },
      { text: 'Prepare evidence of at least C1 English proficiency if you do not qualify for an exemption.', evidence: 7 },
      { text: 'Submit through the consortium’s admissions route by 1 pm WAT on 10 January 2027.', evidence: 0 },
    ],
    preparation: [
      { text: 'Add up your periods of journalism work to see whether they amount to at least three months of full-time experience.', evidence: 6 },
    ],
    documents: [
      { text: 'Evidence of English at CEFR C1 or above, unless you qualify for an exemption.', evidence: 7 },
    ],
  },
  'perimeter-scholars-international': {
    audience: { text: 'Usually graduates in physics or maths. Other degrees may qualify by exception. Some international applicants must prove English proficiency.', evidence: [2, 3, 4] },
    fingerprint: 'O_2wRh4Fgj_Ea7d3tn5WmPDm2Oi4LwZEI-aO164ajhU',
    version: 55,
    route: 'Perimeter’s online master’s admissions',
    summary: 'Apply online for admission. The admissions process also considers you for a full scholarship.',
    watchOut: 'There is no application fee. Check the English-language test requirement before paying for a test.',
    steps: [
      { text: 'If the English-language proof requirement applies to you, check which tests Perimeter accepts.', evidence: 4 },
      { text: 'Open the admissions application through the Apply online link on Perimeter’s page.', evidence: 1 },
      { text: 'Submit by 5:59 am WAT on 25 January 2027.', evidence: 0 },
    ],
    preparation: [
      { text: 'Find out whether the English requirement applies to you before paying for a language test.', evidence: 4 },
    ],
    documents: [
      { text: 'If English-language proof applies to you, accepted tests include TOEFL, IELTS, C1 Advanced and C2 Proficiency.', evidence: 4 },
    ],
  },
  'pulitzer-global-reporting-grants': {
    audience: { text: 'Journalists in any country, whether employed by a newsroom or working freelance.', evidence: [1] },
    fingerprint: 'h65skcl3wDc1OWsInCokWBvbcqHDURLJhQ7J63pqJ1M',
    version: 56,
    route: 'Pulitzer Center’s Global Reporting Grants application',
    summary: 'Staff and freelance journalists worldwide can request funding for reporting expenses.',
    watchOut: 'There is no fixed deadline. The reviewed page does not confirm an application fee or a decision timetable.',
    steps: [
      { text: 'Draft a detailed budget for the expenses needed to report your story.', evidence: 2 },
      { text: 'Use the Global Reporting Grants application route once your budget is ready. The Pulitzer Center awards these grants on a rolling basis.', evidence: 0 },
    ],
    preparation: [
      { text: 'List your expected reporting expenses by item so you can explain the amount you are requesting.', evidence: 2 },
    ],
    documents: [
      { text: 'A detailed budget covering the costs of reporting your story.', evidence: 2 },
    ],
  },
  'rufford-small-grants-nature-conservation': {
    audience: { text: 'Conservation projects in Nigeria qualify geographically. The fund prioritises master’s and PhD students and recent graduates.', evidence: [1, 2, 3] },
    fingerprint: 'KS5YHlKz28XvSBNOULSfLE-Az0BPmwg_9-fMkR3Equ8',
    version: 58,
    route: 'Rufford’s grants application portal',
    summary: 'Check your project location and whether you meet Rufford’s career-stage requirements before submitting.',
    watchOut: 'Rufford excludes undergraduates and focuses on current MSc or PhD students and recent graduates. The reviewed page does not state an application fee.',
    steps: [
      { text: 'Check the project country on Rufford’s list of eligible locations, which includes Nigeria.', evidence: 2 },
      { text: 'If you are outside Rufford’s priority group, check the additional criteria before applying.', evidence: 3 },
      { text: 'Submit a completed application through Rufford’s grants portal at any time of year.', evidence: 0 },
    ],
    preparation: [
      { text: 'Check which career-stage rules apply to you before drafting your application, particularly if you are outside the priority group.', evidence: 3 },
    ],
  },
  'radboud-international-masters-scholarship': {
    audience: { text: 'Applicants outside the EU and EEA with a bachelor’s earned or expected outside the Netherlands and no Dutch degree. Check course exclusions.', evidence: [2, 3, 4] },
    fingerprint: 'SjusT2i4KSt_ZdDNJH_y6k3SfhRjm9rStthUhm7AXoQ',
    version: 59,
    route: 'Scholarship selection in the OSIRIS master’s application',
    summary: 'Select the Radboud Scholarship in OSIRIS as you apply for admission. The initial submission deadline comes before the deadline to complete your file.',
    watchOut: 'Radboud normally charges a non-refundable €100 before processing an application with international prior education. Check the university’s exemptions.',
    steps: [
      { text: 'Indicate that you want to apply for the Radboud Scholarship in the OSIRIS master’s application.', evidence: 5 },
      { text: 'Submit the OSIRIS application by 11:59 pm WAT on 31 January 2027.', evidence: 0 },
      { text: 'Check that the file is complete by 11:59 pm WAT on 14 February 2027.', evidence: 1 },
      { text: 'If you choose a bank transfer to pay the admission fee, use the bank details in Radboud’s AcceptEmail.', evidence: 12 },
    ],
    preparation: [
      { text: 'Set a reminder for the later file-completion date as well as your initial submission date.', evidence: 1 },
    ],
  },
  'wikimedia-nigeria-national-funding-program': {
    audience: { text: 'Wikimedia contributors and groups based in Nigeria. If applying from elsewhere, check the rules for working with Nigerian partners.', evidence: [1, 2] },
    fingerprint: 'DVP_s0mKfjwWU51G4wKMOFvhaxOVT5POK3uLjhJofkc',
    version: 60,
    route: 'Application box on the Wikimedia Nigeria programme page',
    summary: 'Confirm your connection to the Nigerian Wikimedia community and use the application box on the programme page.',
    watchOut: 'The 31 December deadline has no stated time. The reviewed notice does not specify an application fee.',
    steps: [
      { text: 'If applying as an individual, check the Nigerian residence and contribution rules. If applying as a group, check that your group is based in Nigeria.', evidence: 1 },
      { text: 'Use the application box on the Wikimedia Nigeria funding page to submit your proposal.', evidence: 4 },
      { text: 'Submit for this cycle by 31 December 2026. The closing time is unstated.', evidence: 0 },
    ],
    preparation: [
      { text: 'If you are applying from outside Nigeria, check whether your work with a Nigerian partner or community meets the programme rules.', evidence: 2 },
    ],
  },
  'st-gallen-global-ideas-competition': {
    audience: { text: 'University students born in 1997 or later studying for a master’s or higher degree in any discipline.', evidence: [1, 2] },
    fingerprint: 'S3C1MA6zz8HsbyF9FgL64ZKGXrxei7p3kaWno9zuxUw',
    version: 62,
    route: 'St. Gallen Symposium’s Global Ideas Competition entry',
    summary: 'Check that your postgraduate enrolment and year of birth qualify. Follow the organiser’s instructions for the solution brief and three-minute video in English.',
    watchOut: 'The organiser uses UTC−12 for the closing time. This makes the cutoff 12:59 pm WAT on 2 February 2027.',
    steps: [
      { text: 'Confirm that you are enrolled in a master’s or higher programme at a university and were born in 1997 or later.', evidence: 2 },
      { text: 'Complete your competition submission by 12:59 pm WAT on 2 February 2027.', evidence: 0 },
    ],
    preparation: [
      { text: 'Check that your current enrolment meets the postgraduate rule before starting your entry.', evidence: 2 },
    ],
  },
  'aws-educate': {
    audience: { text: 'Beginners learning cloud computing. The jobs board has a separate minimum age of 18.', evidence: [ 1 ] },
    fingerprint: '_5pwCR5yExNf7WmWenR6ZcX4wvsVnLTRl7YBQTFUH0k',
    version: 67,
    route: 'AWS Educate learner registration',
    summary: 'Practise cloud skills at your own pace with free AWS lessons and labs.',
    watchOut: 'The training and the jobs board have different access rules. Each employer sets its own requirements.',
    steps: [
      { text: 'Open AWS Educate and register as a learner with your email address.', evidence: 0 },
      { text: 'Choose a course on storage, computing or databases and try the practical exercises.', evidence: 3 },
    ],
    preparation: [
      { text: 'Pick one cloud topic you want to practise first, such as storage, computing or databases.', evidence: 3 },
    ],
  },
  '3mtt-nigeria-fellow-training': {
    audience: null,
    fingerprint: 'g8LFTiojVG6nZzqPjIB9A1HyySxohv3qsmYbZXwYQhY',
    version: 68,
    route: '3MTT fellow portal',
    summary: 'Use Nigeria’s 3MTT programme to register your interest in technical skills training.',
    watchOut: 'Registration does not guarantee a place. Confirm the current costs and closing date with 3MTT.',
    steps: [
      { text: 'Check who the current 3MTT cohort accepts and whether new fellows can still register.', evidence: 3 },
      { text: 'Choose the fellow application route and complete registration on the linked 3MTT portal.', evidence: 2 },
    ],
    preparation: [
      { text: 'Read the current cohort notice to check both eligibility and registration availability before you start the form.', evidence: 3 },
    ],
  },
  'harvard-cs50x': {
    audience: { text: 'First-time programmers can start without prior coding experience or admission to Harvard.', evidence: [ 1 ] },
    fingerprint: 'LY1ZIeUjU4IIdbuTh74CSNb-AWOSvCwMngJ3R144MQs',
    version: 69,
    route: 'CS50x OpenCourseWare',
    summary: 'Study programming online through Harvard’s free course materials, exercises and final project.',
    watchOut: 'For a verified certificate or academic credit, check the separate enrolment route and the current course year’s submission rules.',
    steps: [
      { text: 'Open CS50x and start with the first week of the introductory course.', evidence: 0 },
      { text: 'Work through the programming exercises and plan your final project.', evidence: 3 },
      { text: 'If you want feedback on submitted work, create an edX account.', evidence: 4 },
    ],
    preparation: [
      { text: 'Decide whether you want feedback on your assignments so you know whether to set up an edX account.', evidence: 4 },
    ],
  },
  'bif-biomedical-research-travel-grants': {
    audience: { text: 'MD or PhD students and postdocs in basic biomedical research who plan a visit to a European lab.', evidence: [ 2, 3, 4, 5 ] },
    fingerprint: 'TJw8sCJXmz0jXQsA3zpZ6moCbqHNvChkJ1x6hpLPUVk',
    version: 70,
    route: 'BIF online travel grant application',
    summary: 'Apply for a contribution towards travel and accommodation for a research visit lasting up to three months.',
    watchOut: 'Check what you will need to pay for living costs, insurance and a visa. The application fee is unconfirmed.',
    steps: [
      { text: 'Check that your research and proposed European lab visit meet the travel grant rules.', evidence: 2 },
      { text: 'Use BIF’s eligibility page to check the time limit since your university entrance qualification.', evidence: 3 },
      { text: 'Count back from departure. Submit through BIF’s portal between six months and six weeks before you leave.', evidence: 0 },
    ],
    preparation: [
      { text: 'Write down your planned departure date so you can calculate when your application window opens and closes.', evidence: 0 },
    ],
  },
  'amnesty-introduction-human-rights': {
    audience: { text: 'Learners looking for an online introduction to human rights.', evidence: [ 1 ] },
    fingerprint: '0XY8EVNEO5bTx4kXdTtB3LzMBEhMst4UDCokN4vskMw',
    version: 71,
    route: 'Amnesty Human Rights Academy course directory',
    summary: 'Study the basics of human rights in a free online course lasting about 90 minutes.',
    watchOut: 'The organiser’s link opens a course directory. Check that the introductory course itself is open.',
    steps: [
      { text: 'Open Amnesty’s online course directory and select Introduction to Human Rights.', evidence: 0 },
      { text: 'Follow the link to the academy and set aside about 90 minutes for the introductory course.', evidence: 2 },
    ],
    preparation: [
      { text: 'Pick a time when you can spend about 90 minutes on the course.', evidence: 2 },
    ],
  },
};
