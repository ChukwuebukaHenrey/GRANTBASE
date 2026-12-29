// Run on a trusted device with the same variables as the staging Edge Function.
import { telegramClient, validSettings } from '../supabase/functions/automation/telegram.ts';

const cfg={token: process.env.TELEGRAM_BOT_TOKEN ?? '', admin: process.env.TELEGRAM_ADMIN_CHAT_ID ?? '',
  secret: process.env.TELEGRAM_WEBHOOK_SECRET ?? '', origin:process.env.SITE_ORIGIN ?? ''};
const base=process.env.SUPABASE_URL?.replace(/\/$/,'');
if (!validSettings(cfg) || base!=='https://gucafmihsysrqftdeico.supabase.co' || cfg.origin!=='https://grantbase-staging.pages.dev')
  throw Error('Check the GrantBase staging project, site origin, private chat ID, bot token and webhook secret.');
const call=telegramClient(cfg.token,fetch);
const url=base+'/functions/v1/automation/telegram';
try {
  const info=await call('getWebhookInfo',{}) as {url:string};
  if (info.url && info.url!==url) throw Error('different webhook');
  const chat=await call('getChat',{chat_id:cfg.admin}) as {id:number;type:string};
  if (chat.type!=='private' || String(chat.id)!==cfg.admin) throw Error('wrong chat');
  if (await call('setWebhook',{url,secret_token:cfg.secret,allowed_updates:['callback_query','message'],
    drop_pending_updates:false,max_connections:1})!==true) throw Error('registration failed');
  const proof=await call('getWebhookInfo',{}) as {url:string;allowed_updates?:string[]};
  if (proof.url!==url || proof.allowed_updates?.sort().join(',')!=='callback_query,message') throw Error('registration unverified');
  console.log('Confirmed the staging callback URL and delivery of messages and approval callbacks.');
} catch {
  console.error('Could not verify registration. Use a dedicated staging bot, start a private chat and check its configuration.');
  process.exitCode=1;
}
