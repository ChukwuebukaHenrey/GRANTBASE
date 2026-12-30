import {publicLink} from './access.ts';

// Public role inboxes checked against these first-party pages on 30 December 2026.
// Never turn a search result, page text or a Telegram command into a recipient.
type Inbox = {team:string;address:string;source:string};
const offices = new Map<string,Inbox>([
  ['kent.ac.uk',{team:'Kent · Web Content and Editorial',address:'WebEditors@kent.ac.uk',
    source:'https://www.kent.ac.uk/legal/copyright'}],
  ['lboro.ac.uk',{team:'Loughborough · Copyright and Licensing',address:'copyright@lboro.ac.uk',
    source:'https://www.lboro.ac.uk/services/library/copyright/copyright-policy/'}],
]);
const nlng={team:'NLNG · General enquiries',address:'Contact@nlng.com',source:'https://www.nlng.com/contact-us'};

// Telegram inline keyboards support HTTPS, not mailto. Opening compose never
// sends mail. Keep Telegram references and owner instructions outside the URL.
function compose(inbox:Inbox,subject:string,body:string) {
  const params=new URLSearchParams({view:'cm',fs:'1',to:inbox.address,su:subject,body});
  const url='https://mail.google.com/mail/?'+params.toString().replaceAll('+','%20');
  return {
    line:inbox.team+'\n'+inbox.address,
    link:{label:inbox.team,url:inbox.source},
    buttons:url.length<=2000 ? [[{text:'Email in Gmail',url}]] : [],
  };
}

export function permissionEmail(target:string,followUp=false) {
  const host=new URL(target).hostname;
  const inbox=publicLink(target)?offices.get(host.replace(/^www\./,'')):undefined;
  const subject=(followUp?'Follow-up · ':'')+'Permission to list opportunities from '+host;
  const body=[
    followUp?'Hello, I’m following up on my earlier request for GrantBase.':'Hello, I’m writing on behalf of GrantBase. We help Nigerian students find verified opportunities.',
    'May we automatically check this page for up to 30 days?',
    target,
    'We’d keep short excerpts privately to check facts and write our own summaries, with credit and a link to you. This may include commercial use. We won’t republish your articles or images.',
    'Please confirm in writing which pages we may check, how often, how long we may keep the excerpts, how to credit you and when permission expires.',
    'Thank you,\nGrantBase',
  ].join('\n\n');
  return {subject,body,contact:inbox?compose(inbox,subject,body):undefined};
}

export function nlngEnquiry() {
  return compose(nlng,'Official NLNG Undergraduate Scholarship Scheme announcement',
    'Hello,\n\nCould you share the official link to the current NLNG Undergraduate Scholarship Scheme (UGSS) announcement, including eligibility, the deadline and how to apply? If applications are closed, please let us know.\n\nThank you,\nGrantBase');
}
