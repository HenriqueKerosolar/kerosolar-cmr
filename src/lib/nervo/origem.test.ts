import { describe, expect, it } from 'vitest'
import { origemDoLead } from './origem'

describe('origemDoLead — canal, campanha e anúncio (nunca inventa)', () => {
  it('anúncio de clique-para-WhatsApp sem campanha: só o anúncio', () => {
    expect(origemDoLead({ source: 'whatsapp', adReferral: { source_id: ' 1202 ' } })).toEqual({ sourceChannel: 'whatsapp', channel: 'whatsapp', sourceAdId: '1202', sourceCampaignId: null, sourceCampaignName: null })
  })
  it('campanha informada no referral (Marketing) vale mais que a do site', () => {
    const o = origemDoLead({ source: 'instagram', adReferral: { source_id: 'AD', campaign_id: 'C1', campaign_name: 'Verão' }, utmReferral: { utm_id: 'X', utm_campaign: 'outra' } })
    expect(o).toMatchObject({ sourceCampaignId: 'C1', sourceCampaignName: 'Verão', sourceAdId: 'AD' })
  })
  it('lead do site: campanha pelos utm e canal "site"', () => {
    expect(origemDoLead({ source: 'webchat', utmReferral: { utm_source: 'google', utm_campaign: 'solar-sp', utm_id: 987 } })).toEqual({ sourceChannel: null, channel: 'site', sourceAdId: null, sourceCampaignId: '987', sourceCampaignName: 'solar-sp' })
  })
  it('sem origem no lead usa o canal da conversa; simulador não conta como canal', () => {
    expect(origemDoLead({ source: null, conversationChannel: 'facebook' }).channel).toBe('facebook')
    expect(origemDoLead({ source: 'simulator', conversationChannel: null }).channel).toBe('desconhecido')
    expect(origemDoLead({}).channel).toBe('desconhecido')
  })
  it('sem canal nem conversa: canal gravado com o anúncio (DM) ou clique-para-WhatsApp (source_type)', () => {
    expect(origemDoLead({ adReferral: { source_id: 'A', channel: 'instagram' } }).sourceChannel).toBe('instagram')
    expect(origemDoLead({ adReferral: { source_id: 'A', source_type: 'ad' } }).sourceChannel).toBe('whatsapp')
    expect(origemDoLead({ adReferral: { source_id: 'A' } }).channel).toBe('desconhecido')
  })
})
