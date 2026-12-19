// User-facing copy for every database error code (GBnnn). The admin editor and the site show these instead of
// raw Postgres messages. Test P-ERR scans the migrations so a new code cannot ship without copy.
export const DB_ERRORS: Record<string, { who: 'member' | 'staff' | 'system'; message: string }> = {
  GB001: { who: 'member', message: 'Accounts are for people aged 18 or over. You can still browse and get the weekly digest.' },
  GB010: { who: 'staff', message: 'Use the Publish or Withdraw buttons to change status; it can\'t be edited directly.' },
  GB020: { who: 'staff', message: 'Your role can\'t do this. Ask an admin.' },
  GB021: { who: 'staff', message: 'This cycle no longer exists. Refresh the page.' },
  GB022: { who: 'staff', message: 'Withdrawn or archived cycles can\'t be published. An admin can reinstate a withdrawn cycle.' },
  GB023: { who: 'staff', message: 'Add at least one evidence quote from the official page before publishing.' },
  GB024: { who: 'staff', message: 'Check the deadline and its quote. For undated registration, an admin must recheck the official page and add fresh open_status evidence.' },
  GB025: { who: 'staff', message: 'This listing is high risk (fee, off-domain link or scam signals). An admin must publish it.' },
  GB026: { who: 'staff', message: 'Explain the fee in "Fee note" (amount and what it is for) before publishing.' },
  GB027: { who: 'staff', message: 'Give a reason. It is recorded in the audit log.' },
  GB028: { who: 'staff', message: 'Choose an outcome for this report.' },
  GB029: { who: 'staff', message: 'Only withdrawn or quarantined cycles can be reinstated.' },
  GB030: { who: 'member', message: 'Please sign in again.' },
  GB031: { who: 'staff', message: 'The apply link isn\'t on the organisation\'s own website. An admin must approve off-domain links.' },
  GB032: { who: 'staff', message: 'Two people reported this listing, so it is quarantined. An admin must review it before it goes back up.' },
  GB034: { who: 'staff', message: 'This listing has some risk signals, so a different editor must review and publish it. Ask a colleague.' },
  GB033: { who: 'staff', message: 'Only an admin can lower a risk score.' },
  GB035: { who: 'staff', message: 'This source can\'t be checked yet. Record its permission (allowed or restricted, with the robots.txt or terms basis) first. Forbidden or inactive sources can\'t be checked.' },
  GB036: { who: 'staff', message: 'Choose what you found: no change, new cycle found, changed, closed or unreachable.' },
  GB037: { who: 'staff', message: 'This evidence link is from an aggregator or another secondary source. Quote the organiser\'s official page instead: aggregators are leads, not evidence.' },
  GB038: { who: 'staff', message: 'That source, submission or cycle no longer exists. Refresh the page.' },
  GB039: { who: 'staff', message: 'Pick one submission or one cycle to check for duplicates.' },
  GB040: { who: 'staff', message: 'Only an admin can set or change an organisation\'s official website. Ask an admin to check it and add it.' },
  GB041: { who: 'staff', message: 'A rule is marked verified only when a second editor, signed in as themselves, checks the rule exactly as written. Ask a colleague to verify it.' },
  GB042: { who: 'staff', message: 'Use a plain https link: lowercase website name, no port, no user name, no backslash, no spaces and no dot at the end. Copy it again from the official page.' },
  GB043: { who: 'staff', message: 'Only an admin can change a source\'s address, type or "primary" setting.' },
  GB044: { who: 'staff', message: 'That address is a shared ending used by many unrelated sites (like edu.ng). Register the organisation\'s own website instead.' },
  GB045: { who: 'staff', message: 'Published versions are created only by the Publish button and can\'t be edited.' },
  GB050: { who: 'staff', message: 'The deadline has already passed, so this can\'t be published as open. Check the official page: correct the deadline if it was extended, or leave the listing closed.' },
  GB060: { who: 'staff', message: 'That address can\'t be an organisation\'s own website: it is a shared ending (like com.ng) or a site anyone can publish on (Google Forms, blogs, link shorteners). Use the organisation\'s own domain.' },
  GB061: { who: 'staff', message: 'A trusted subdomain must be a subdomain of the organisation\'s own website (for example apply.example.org) and not a site anyone can publish on.' },
  GB062: { who: 'staff', message: 'An evidence link points to a website that isn\'t the organisation\'s own. Use the organiser\'s official page, or ask an admin to approve that exact link.' },
  GB067: { who: 'staff', message: 'Record the terms or written permission that allow this feed to be collected.' },
  GB068: { who: 'staff', message: 'This URL already exists as a different source. Check the source registry.' },
  GB069: { who: 'staff', message: 'Choose whether to accept or dismiss this lead.' },
  GB080: { who: 'staff', message: 'Someone changed this draft. Copy your edits, reload the listing and review the latest version before continuing.' },
  GB081: { who: 'staff', message: 'Complete the programme, listing and evidence together. Each quote needs a field and a source URL.' },
  GB082: { who: 'staff', message: 'This listing or existing rule needs manual review. Check its status and conflicting sources.' },
  GB083: { who: 'staff', message: 'Choose one or more supported values for this criterion. Remove duplicate selections.' },
  GB084: { who: 'staff', message: 'Choose a saved eligibility quote from the official listing page or a verified organiser website.' },
  GB085: { who: 'staff', message: 'Check the proposed rule and quote. A second editor must independently enter the same criterion and values.' },
  GB086: { who: 'staff', message: 'This rule is awaiting review. Save any changed proof and ask a second editor to verify before publishing.' },
  GB087: { who: 'staff', message: 'A single requirement is only a partial check. Keep the listing marked partial or review all requirements manually.' },
  GB070: { who: 'staff', message: 'Enter a source name between 3 and 160 characters.' },
};

/** Maps a PostgREST/Postgres error message to friendly copy. Unknown errors get a generic line plus the raw code. */
export function friendlyDbError(message: string | null | undefined): string {
  const code = /\bGB\d{3}\b/.exec(message ?? '')?.[0];
  return code && DB_ERRORS[code] ? DB_ERRORS[code].message : 'Something went wrong. Try again, and tell an admin if it keeps happening.';
}
