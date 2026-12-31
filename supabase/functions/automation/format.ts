import { Buffer } from 'node:buffer';

export function button(action:string, label:string, id:string, key:string) {
  const encoded = Buffer.from(id.replaceAll('-',''),'hex').toString('base64url');
  return { text: label, callback_data: [action,encoded,key].join('.') };
}
// Telegram offsets use UTF-16 code units, the same units as JS string.length.
// Format the final plain text so names, URLs and quotes never become markup.
type Entity={type:'bold'|'code'|'pre'|'text_link';offset:number;length:number;url?:string};
type Link={label:string;url:string};
const label=/^(?:Category|Original lead|Organiser|Eligibility|Funding|Deadline|Fee|Cost|Conditions|Route|Approve|Reject|Open editor|Manual review|Check|Policy|Website|Subject|Source|Reference|Status|Last check|Today|Waiting|Held|Permission requests|Backup search configured|Hack Club Hackathons)(?= · )/;
const command=/^\/(?:source|revoke|notice|find|facts|draft|requested|declined|refresh|policy|permissions|status|pipeline)\b/;

export function styled(text:string,headings:string[]=[],block?:string,...links:Link[]) {
  const entities:Entity[]=[];
  const start=block?text.indexOf(block):-1;
  const end=start+(block?.length??0);
  let offset=0;
  for(const line of text.split('\n')) {
    const field=label.exec(line)?.[0];
    if(offset===start && block) entities.push({type:'pre',offset,length:block.length});
    if(offset<start || offset>=end) {
      const link=links.find(l=>l.label===line);
      if(link) entities.push({type:'text_link',url:link.url,offset,length:line.length});
      else if(command.test(line)) entities.push({type:'code',offset,length:line.length});
      else if(line && (offset===0 || headings.includes(line) || line==='How to apply' || line==='Proposed corrections'))
        entities.push({type:'bold',offset,length:line.length});
      else if(field) entities.push({type:'bold',offset,length:field.length});
      else if(/^\d+\. /.test(line)) entities.push({type:'bold',offset,length:line.indexOf(' ')});
    }
    offset+=line.length+1;
  }
  return {text,entities};
}
