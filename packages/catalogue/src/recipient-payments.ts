// Older releases filed reviewed payments under 'benefit'. Match the original
// source and its exact digest so edits must go back through classification.
const reviewedDigests = new Map<string, string>([
  ["https://training.vbc.ac.at/summer-school/", "e033dfd9d2a8c3744c9b254811df036d85d7ac9dee900ac3793063fb1d2a0be1"],
  ["https://www.worldpressphoto.org/media-center/media-release/2026/2027-world-press-photo-contest-opens", "b9db6f8fd216283bc8bde3ec3fd6bb1a6ca17ba154cb6e0ccd586216bec18ef7"],
  ["https://www.studyinjapan.go.jp/en/_mt/2026/12/1_2027Application_Guidelines_for_Teacher_Training_Students.pdf", "5beda60380416f171b9161eb73d91619c5ba7aeb38af3699434df8fc24644ab2"],
  ["https://careers.cern/jobs/cern-openlab-summer-student-programme-2027/", "f2f1307d7600793e20f0deeb3cb5c322d13595db6079b0d7243cca42ee0a91ca"],
  ["https://phd.pages.ista.ac.at/scientific-internships/", "96bee2ad7bd0470b2db608099adafc74731fe53baa0b06378c1ea9079b28b010"],
  ["https://admissions.kaust.edu.sa/study/internships", "eff96fc6c5522d78ec8bb945dd78073bb3d31da5556e3d67f8bbe68ec479f196"],
  ["https://www.rockefeller.edu/surf/", "b7a83005e71e1e262842aef81305fc354b1458a4f348a58930538fa7c42387cb"],
  ["https://summerstudents.desy.de/", "ee9b19e446c0cd4dfd6aa48ee58dbdce6b35582abcbd851ff431d63738b9773e"],
  ["https://www.oist.jp/admissions/research-internship", "859074bd9e932b76d0d3ae74049333b9c894b0945b77cf482d35cc6871070f91"],
  ["https://stipendiumhungaricum.hu/news/apply-for-the-2027-2028-stipendium-hungaricum-scholarship-programme/", "044f7dc119572891534be5c42929c893cc012fc73b86994a9e21b876366303a1"],
  ["https://www.gatescambridge.org/programme/the-scholarship/", "4df31797ee2fe75b00862233b915049352d62cd997d73afd5f07f1aa3a9f2cee"],
  ["https://thielfellowship.org/faq", "f8bd326be0d1ed65af883a5aeac7bcc9732505df58a7390adb6b86ed21bc06c3"],
  ["https://www.awesomefoundation.org/en", "f2d3bfb9333a0a047b38374a08b5e07beb95ef2564972899caf6938acd6edc28"],
  ["https://svcg.education.gov.ng/", "1645d731809fab84be8259d3d7d753d004ec14541ef400985b1c6f404a20af79"],
]);

export interface BenefitEvidence { field: string; url: string; quote?: string; quote_hash?: string }

export function offersRecipientPayment(evidence?: readonly BenefitEvidence[]): boolean {
  return evidence?.some(({ field, quote, quote_hash, url }) => {
    if (quote !== undefined) return field === 'benefit.recipient_payment' && !!quote.trim();
    if (!quote_hash || !/^[a-f0-9]{64}$/.test(quote_hash)) return false;
    return field === 'benefit.recipient_payment' || (field === 'benefit' && reviewedDigests.get(url) === quote_hash);
  }) ?? false;
}
