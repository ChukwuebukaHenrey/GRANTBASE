import { brevoSender } from './lib/distribution/src/dispatch.ts';
import { buildDailyDigestPreview, type CycleCtx } from './lib/distribution/src/emails.ts';
import { consumeTicket, stagingCheckLinks, stagingCycleLinks, STAGING_ORIGIN } from './staging.ts';

export interface PreviewEdition {
  new: string[]; closing: string[]; day: string; cycles: Record<string, CycleCtx | null>;
}

export async function dailyPreview(req: Request, deps: {
  sender?: string; key?: string; liveEnabled: boolean;
  reserveDirect(): Promise<boolean>;
  take(hash: string, actor: string, sender: string): Promise<PreviewEdition | { empty: true } | null>;
}) {
  const params = new URL(req.url).searchParams;
  const actor = params.get('actor');
  const { sender, key } = deps;
  const deny = () => Response.json({ check: 'refused' }, { status: 403 });
  if (params.size !== 2 || params.get('digest') !== 'daily-preview' || !actor ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(actor) ||
      !sender || !key?.trim() || deps.liveEnabled) return deny();
  try {
    let edition: PreviewEdition | undefined;
    const ok = await consumeTicket(req.headers.get('Authorization'), async hash => {
      const data = await deps.take(hash, actor, sender);
      if (data && !('empty' in data)) edition = data;
      return data !== null;
    });
    if (!ok) return deny();
    if (!edition) return Response.json({ check: 'no-current-items', accepted: false }, { status: 409 });
    const { day, closing, new: fresh, cycles } = edition;
    const message = await buildDailyDigestPreview({ day, new: fresh, closing }, {
      origin: STAGING_ORIGIN, loadCycle: async id => {
        const ctx = cycles[id];
        if (!ctx) return null;
        const staged = stagingCycleLinks(ctx);
        if (!stagingCheckLinks(staged, id)) throw new Error('Invalid listing link');
        return staged;
      },
    });
    if (!await deps.reserveDirect()) return Response.json({ check: 'budget unavailable' }, { status: 503 });
    const result = await brevoSender(key, { email: sender, name: 'Grantbase' })(sender, message);
    return Response.json({ check: 'daily-preview', accepted: result.ok, error: result.error },
      { status: result.ok ? 200 : 502 });
  } catch {
    return Response.json({ check: 'unconfirmed' }, { status: 503 });
  }
}
