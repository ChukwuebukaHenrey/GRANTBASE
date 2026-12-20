// Legacy published snapshots tagged these primary-source quotes as generic benefits.
// An edited or missing quote needs a new editorial classification.
const reviewedQuotes = new Map<string, string>([
  ["https://training.vbc.ac.at/summer-school/", "This includes a monthly stipend of approximately €820 net, fully funded student accommodation in Vienna, a Vienna public transport card, and reimbursement of travel costs to and from Vienna."],
  ["https://www.worldpressphoto.org/media-center/media-release/2026/2027-world-press-photo-contest-opens", "€1,000 for each of the winners and an additional €10,000 for the World Press Photo of the Year winner"],
  ["https://www.studyinjapan.go.jp/en/_mt/2026/12/1_2027Application_Guidelines_for_Teacher_Training_Students.pdf", "After arrival in Japan, 143,000 yen per month will be paid."],
  ["https://careers.cern/jobs/cern-openlab-summer-student-programme-2027/", "A 94 CHF per calendar day net subsistence allowance."],
  ["https://phd.pages.ista.ac.at/scientific-internships/", "Scientific interns will have an employment contract with ISTA and receive a minimum salary of EUR 1,583 gross/month"],
  ["https://admissions.kaust.edu.sa/study/internships", "VSRP internship is a fully funded program. The benefits included in the program are: USD $1000 Monthly Stipend Private Bedroom/Bathroom Airfare to KAUST and back"],
  ["https://www.rockefeller.edu/surf/", "SURF students receive a stipend of $6,500.00. Free housing will be provided for students who cannot commute."],
  ["https://summerstudents.desy.de/", "They will get DESY Hostel accommodation provided free-of-cost during the full programme period. The students will receive a salary of 28,50 Euro per day and at least partial reimbursement of travel costs."],
  ["https://www.oist.jp/admissions/research-internship", "Internship Allowance 2,400 JPY per working day Transportation Support OIST Shuttle Bus Pass"],
  ["https://stipendiumhungaricum.hu/news/apply-for-the-2027-2028-stipendium-hungaricum-scholarship-programme/", "Tuition-free education Monthly stipend Accommodation contribution Medical insurance(s)"],
  ["https://www.gatescambridge.org/programme/the-scholarship/", "a maintenance allowance for a single student"],
  ["https://thielfellowship.org/faq", "Fellows receive $250,000, spread out over two years. We do not take equity in your company."],
  ["https://www.awesomefoundation.org/en", "We award $1,000 grants every month"],
  ["https://svcg.education.gov.ng/", "S-VCG provides milestone-based grants, structured validation support, and a national innovation repository"],
]);

export interface BenefitEvidence { field: string; quote: string; url: string }

export function offersRecipientPayment(evidence?: readonly BenefitEvidence[]): boolean {
  return evidence?.some(({ field, quote, url }) =>
    (field === 'benefit.recipient_payment' && quote.trim().length > 0) ||
    (field === 'benefit' && reviewedQuotes.get(url) === quote)
  ) ?? false;
}
