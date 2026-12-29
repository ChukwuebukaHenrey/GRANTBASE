import {publicRead} from './access.ts';
import { automation, database } from './handler.ts';

const env = (key:string) => Deno.env.get(key)?.trim() ?? '';
const url = env('SUPABASE_URL').replace(/\/$/,'');
// GrantBase's deployed research worker can use only the explicitly enabled
// free integrations. Historical budgets and paid keys never reach it.
const freeResearch = (key:string) => key==='INTAKE_SEARCH_ENABLED' || /^(TAVILY|FIRECRAWL|GEMINI)_(FREE_TIER_ENABLED|API_KEY)$/.test(key) ? env(key) : '';
const cfg = {
  research:url==='https://gucafmihsysrqftdeico.supabase.co' ? freeResearch : undefined,
  enabled:env('SCHOLARSHIP_AUTOMATION_ENABLED')==='true',
  admin:env('TELEGRAM_ADMIN_CHAT_ID'),token:env('TELEGRAM_BOT_TOKEN'),
  secret:env('TELEGRAM_WEBHOOK_SECRET'),origin:env('SITE_ORIGIN'),
  ai:env('AI_EXTRACTION_ENABLED')==='true'
    ? {account:env('CLOUDFLARE_ACCOUNT_ID'),token:env('CLOUDFLARE_AI_TOKEN')} : undefined,
};
const rpc = database(url,env('SUPABASE_SERVICE_ROLE_KEY'),fetch);
Deno.serve(req=>automation(req,cfg,rpc,fetch,publicRead));
