// Origem do lead (canal, campanha e anúncio) para o Marketing e para os agentes do Mind — função PURA, sem banco.
//
// De onde vem cada dado (10/12/2026, pedido do Mind para o diagnóstico da KeroSolar):
//  - anúncio: `Contact.adReferral.source_id` (clique-para-WhatsApp da Meta, ou o `referral.adId` da DM que o Marketing entrega);
//  - campanha: a Meta NÃO manda a campanha no clique (só o anúncio). Vem quando alguém a informa: `adReferral.campaign_id` /
//    `campaign_name` (o Marketing pode mandar no `referral` da DM) ou, nos leads do site, `utmReferral.utm_id` / `utm_campaign`.
//    Sem dado, fica null (nunca inventado); o Marketing sabe a campanha de cada anúncio pelo `sourceAdId`;
//  - canal: o canal de ORIGEM do lead (`Lead.source`) ou, sem ele, o da conversa mais recente ou o do anúncio; lead do site
//    (utm) = "site".

export type SourceChannel = 'facebook' | 'instagram' | 'whatsapp'
export type OriginChannel = SourceChannel | 'site' | 'outro' | 'desconhecido'

export interface LeadOrigin {
  /** Canal para os eventos do Marketing (só os três canais combinados; o resto vai sem o campo). */
  sourceChannel: SourceChannel | null
  /** Canal para o resumo do funil (inclui site, outro e desconhecido). */
  channel: OriginChannel
  sourceAdId: string | null
  sourceCampaignId: string | null
  sourceCampaignName: string | null
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const str = (v: unknown, max: number): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v).slice(0, max)
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null
}
const first = (r: Record<string, unknown> | null, keys: string[], max: number) => {
  if (!r) return null
  for (const k of keys) {
    const v = str(r[k], max)
    if (v) return v
  }
  return null
}

export function origemDoLead(input: { source?: string | null; conversationChannel?: string | null; adReferral?: unknown; utmReferral?: unknown }): LeadOrigin {
  const ad = rec(input.adReferral)
  const utm = rec(input.utmReferral)
  const sourceAdId = first(ad, ['source_id', 'adId', 'ad_id'], 128)
  const fromAd = { id: first(ad, ['campaign_id', 'campaignId'], 128), name: first(ad, ['campaign_name', 'campaignName'], 200) }
  const fromUtm = { id: first(utm, ['utm_id', 'campaign_id'], 128), name: first(utm, ['utm_campaign'], 200) }
  const sourceCampaignId = fromAd.id ?? (fromAd.name ? null : fromUtm.id)
  const sourceCampaignName = fromAd.name ?? (fromAd.id ? null : fromUtm.name)

  // sem canal no lead nem conversa: o canal gravado com o anúncio (ponte de DM) ou, com `source_type`, o clique-para-WhatsApp
  const adChannel = first(ad, ['channel'], 20) ?? (first(ad, ['source_type'], 40) ? 'whatsapp' : null)
  const raw = input.source && input.source !== 'simulator' ? input.source : (input.conversationChannel ?? adChannel)
  const sourceChannel: SourceChannel | null = raw === 'facebook' || raw === 'instagram' || raw === 'whatsapp' ? raw : null
  const hasUtm = !!(utm && (fromUtm.id || fromUtm.name || str(utm.utm_source, 80) || str(utm.gclid, 200) || str(utm.fbclid, 200)))
  const channel: OriginChannel = sourceChannel ?? (raw === 'webchat' || hasUtm ? 'site' : raw ? 'outro' : 'desconhecido')
  return { sourceChannel, channel, sourceAdId, sourceCampaignId, sourceCampaignName }
}
