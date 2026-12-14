import { waitUntil } from '@vercel/functions'
import { clientIp } from './_lib/abuse.js'
import { rememberTeamIp } from './_lib/quoteTeamIp.js'
import { ApiError, handle, json } from './_lib/http.js'
import {
  teamKpis, bookingDetail, callRpc, createRule, createUser, dashboard, deactivateRule, confirmOnlinePayment, deleteBookings, deleteUser, listResource, resolveAllIntegrations, whatsappStatus, whatsappTest, opsDetail, opsSummary, listUsers, monthReport, providerSummary, report, activityReport,
  resolveIntegration, saveProvider, syncManualSales, settlementDetail, settlementPdf, sheetsImport, updateUser,
} from './_lib/admin/handlers.js'
import { LISTS } from './_lib/admin/lists.js'
import { availabilityBoard, availabilityNoShows, availabilityProfile, availabilityUsers, driverProfile, driverUsers, inventoryConfig, recipientProducts } from './_lib/admin/availability.js'
import { changelog, runChangelogSync } from './_lib/admin/changelog.js'
import { saleDuplicates } from './_lib/admin/duplicates.js'
import { metaAds, metaAdsDaily } from './_lib/admin/meta-ads.js'
import { adsReportGet, adsReportPdf, adsReportRules, adsReportSave, adsReportSend } from './_lib/admin/ads-report.js'
import { customRecipientCreate, customRecipientDelete, customRecipientRelink, customRecipientTest, customRecipientUpdate, customReportCreate, customReportDelete, customReportPdf, customReportPreview, customReportSend, customReportsList, customReportUpdate } from './_lib/admin/custom-reports.js'
import { adAttribution, adsLeads, adsSales, adsSummary, runLeadsSync } from './_lib/admin/attribution.js'
import { adsSaleChat, chatOpen } from './_lib/admin/saleChat.js'
import { adsChannels } from './_lib/admin/channels.js'
import { leadOriginGet, leadOriginSave } from './_lib/admin/leadOrigin.js'
import { createRecipient, deleteRecipient, importRecipients, listRecipients, moduleOf, testRecipient, updateRecipient } from './_lib/admin/recipients.js'
import { createPayChoiceFromPanel, getWhatsappTemplates, saveWhatsappTemplates } from './_lib/admin/whatsapp-templates.js'
import { createTransferAccount, deleteTransferAccount, deleteTransferAccountImage, getTransferAccounts, saveTransferSettings, updateTransferAccount, uploadTransferAccountImage } from './_lib/admin/transfer-accounts.js'
import {
  campaignAction, campaignChangePace, campaignChangeTemplate, campaignConnectHook, campaignInboxConnect, campaignInboxMoveSent, campaignContactDelete, campaignContacts, campaignCreate, campaignDetail, campaignImport, campaignImportDelete, campaignOptoutAdd,
  campaignOptoutRemove, campaignOptouts, campaignPreview, campaignSettingsSave, campaignTemplates, campaignTest, campaignsOverview,
} from './_lib/admin/campaigns.js'
import { prospectSend, prospectTemplates } from './_lib/admin/prospects.js'
import { customerDetail, customerSegments } from './_lib/admin/customers.js'
import { autoCrossSellGet, autoCrossSellPreview, autoCrossSellRun, autoCrossSellSave } from './_lib/admin/autoCrossSell.js'
import { crmFunnel } from './_lib/admin/crmFunnel.js'
import { statusBoard } from './_lib/admin/statusBoard.js'
import { crmTeam, crmToday, referralsBoard, teamMonth } from './_lib/admin/crmToday.js'
import { aiStatus, aiSuggest, aiUsage } from './_lib/aiAssist.js'
import { crabyAsk, crabyBriefing, crabyStatus } from './_lib/craby.js'
import { crabyActionCancel, crabyActionConfirm, crabyActionsRecent } from './_lib/crabyActions.js'
import { cardRemoveOldFields, cardSummary, cardTest } from './_lib/superchatCard.js'
import { telegramWebhook } from './_lib/telegram/handler.js'
import { telegramAdmin, telegramCode, telegramConnect, telegramMe, telegramUnlink } from './_lib/telegram/admin.js'
import { whatsappVerify, whatsappWebhook } from './_lib/whatsapp/handler.js'
import { whatsappAdmin, whatsappCode, whatsappConnect, whatsappMe, whatsappUnlink } from './_lib/whatsapp/admin.js'
import { reviewsSummary, saveReviewSettings } from './_lib/admin/reviews.js'
import { tasksList } from './_lib/admin/tasks.js'
import { chatSend } from './_lib/admin/chatSend.js'
import { quoteConnectChat, quoteDeleteTest, quoteDetail, quotePdf, quoteReopen, quoteSend, quoteSendPdf } from './_lib/admin/quotes.js'
import { bookingCancelNotice, quoteCancelNotice } from './_lib/admin/cancelNotice.js'
import { quoteConfirmReminder } from './_lib/admin/confirmReminder.js'
import { quoteSendTemplate } from './_lib/admin/quoteTemplate.js'
import { deleteProductPhoto, uploadProductPhoto, uploadQuotePhoto } from './_lib/admin/product-photos.js'
import { assertCsrf, clearCookies, requireSession, revokeCurrentSession, sessionCookies, type Session } from './_lib/admin/session.js'
import { passwordLogin, userRpc } from './_lib/admin/supabase.js'
import { chatRadarDismiss, chatRadarLabels, chatRadarSetLabel } from './_lib/admin/chatRadar.js'
import type { Me } from './_lib/admin/session.js'
import { paymentGatewayCreateTemplate, paymentGatewayGet } from './_lib/admin/gateways.js'

/**
 * API del dashboard administrativo. UNA función para todas las rutas (`/api/admin/<ruta>`, ver vercel.json) para no gastar
 * funciones de Vercel. Autenticación por cookie HttpOnly con el JWT de Supabase; cada consulta se hace CON ese JWT, de modo que
 * el RLS y los permisos de la base son la barrera real. Las comprobaciones de rol de aquí son una primera capa, no la única.
 */

const MAX_BODY = 64_000

async function readBody(request: Request): Promise<Record<string, unknown>> {
  // Se rechaza por cabecera ANTES de leer: así un cuerpo enorme no llega a reservarse en memoria.
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_BODY) throw new ApiError(413, 'too_large')
  const text = await request.text()
  if (Buffer.byteLength(text) > MAX_BODY) throw new ApiError(413, 'too_large')
  if (!text) return {}
  try {
    const v = JSON.parse(text) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object')
    return v as Record<string, unknown>
  } catch {
    throw new ApiError(400, 'invalid_body')
  }
}

function withCookies(res: Response, cookies: string[]): Response {
  for (const c of cookies) res.headers.append('set-cookie', c)
  return res
}

/**
 * Freno extra a la fuerza bruta (además del de Supabase Auth): máximo 8 fallos cada 10 minutos por IP + correo. Es por instancia
 * (memoria), así que reduce el ritmo del abuso pero no lo sustituye.
 */
const attempts = new Map<string, { n: number; until: number }>()
const MAX_FAILS = 8
const WINDOW_MS = 10 * 60_000
function throttle(key: string): void {
  const now = Date.now()
  const e = attempts.get(key)
  if (e && e.until > now && e.n >= MAX_FAILS) throw new ApiError(429, 'too_many_attempts')
  if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until <= now) attempts.delete(k)
}
const failed = (key: string): void => {
  const now = Date.now()
  const e = attempts.get(key)
  attempts.set(key, e && e.until > now ? { n: e.n + 1, until: e.until } : { n: 1, until: now + WINDOW_MS })
}

async function login(request: Request): Promise<Response> {
  assertCsrf(request)
  const body = await readBody(request)
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || password.length < 1 || password.length > 200) throw new ApiError(400, 'invalid_data')
  const key = `${clientIp(request) ?? '?'}|${email}`
  throttle(key)
  let tokens
  try {
    tokens = await passwordLogin(email, password)
  } catch (e) {
    if (e instanceof ApiError && e.code === 'invalid_credentials') failed(key)
    throw e
  }
  const me = await userRpc<Me | null>(tokens.access_token, 'app_me')
  // Una cuenta sin rol activo no obtiene sesión: ni cookies ni pistas sobre si el usuario existe.
  if (!me) throw new ApiError(403, 'no_role')
  return withCookies(json({ me }), sessionCookies(tokens))
}

export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    const url = new URL(request.url)
    const parts = (url.searchParams.get('route') ?? '').split('/').filter(Boolean)
    url.searchParams.delete('route')
    const p = url.searchParams
    const [a, b, c] = parts

    // Meta verifica la dirección del aviso de Copiloto en WhatsApp (sin sesión: la clave de verificación sale del secreto de la app).
    if (a === 'whatsapp' && b === 'webhook' && !c) return whatsappVerify(p)
    if (a === 'auth' && b === 'me') {
      const s = await requireSession(request)
      return withCookies(json({ me: s.me }), s.setCookies)
    }
    const s: Session = await requireSession(request)
    const done = (res: Response) => withCookies(res, s.setCookies)

    if (a === 'dashboard') return done(await dashboard(s, p))
    if (a === 'payment-gateway' && !b) return done(await paymentGatewayGet(s))
    if (a === 'kpis' && !b) return done(await teamKpis(s, p))
    if (a === 'meta-ads' && !b) return done(await metaAds(s, p))
    if (a === 'meta-ads-daily' && !b) return done(await metaAdsDaily(s, p))
    if (a === 'ads-report' && !b) return done(await adsReportGet(s))
    if (a === 'ads-report' && b === 'rules') return done(await adsReportRules(s))
    if (a === 'ads-report' && b === 'pdf') return done(await adsReportPdf(s, p))
    if (a === 'custom-reports' && !b) return done(await customReportsList(s))
    if (a === 'custom-reports' && b && c === 'pdf') return done(await customReportPdf(s, b, p))
    if (a === 'custom-reports' && b && c === 'preview') return done(await customReportPreview(s, b, p))
    if (a === 'ad-attribution' && !b) return done(await adAttribution(s, p))
    if (a === 'ads-summary' && !b) return done(await adsSummary(s, p))
    if (a === 'ads-sales' && !b) return done(await adsSales(s, p))
    if (a === 'ads-channels' && !b) return done(await adsChannels(s, p))
    if (a === 'ads-sale-chat' && b && !c) return done(await adsSaleChat(s, b))
    if (a === 'ads-sale-lead' && b && !c) return done(await leadOriginGet(s, b))
    if (a === 'ads-leads' && !b) return done(await adsLeads(s, p))
    if (a === 'changelog' && !b) return done(await changelog(s, p))
    if (a === 'provider-summary') return done(await providerSummary(s, p))
    if (a === 'activity-report' && !b) return done(await activityReport(s, p))
    if (a === 'report') return done(await report(s, p, 'json'))
    if (a === 'export') return done(await report(s, p, 'csv'))
    if (a === 'whatsapp' && b === 'status') return done(await whatsappStatus(s))
    if (a === 'campaigns' && !b) return done(await campaignsOverview(s))
    if (a === 'campaigns' && b && !c) return done(await campaignDetail(s, b, p))
    if (a === 'campaign-templates' && !b) return done(await campaignTemplates(s, p))
    if (a === 'prospect-templates' && !b) return done(await prospectTemplates(s))
    if (a === 'chat-radar' && b === 'labels' && !c) return done(await chatRadarLabels(s))
    if (a === 'campaign-contacts' && !b) return done(await campaignContacts(s, p))
    if (a === 'campaign-optouts' && !b) return done(await campaignOptouts(s))
    const recipients = moduleOf(a)
    if (recipients && !b) return done(await listRecipients(recipients, s))
    if (a === 'whatsapp-templates' && !b) return done(await getWhatsappTemplates(s))
    if (a === 'transfer-accounts' && !b) return done(await getTransferAccounts(s))
    if (a === 'ops-summary') return done(await opsSummary(s))
    if (a === 'availability-board' && !b) return done(await availabilityBoard(s, p))
    if (a === 'sale-duplicates' && !b) return done(await saleDuplicates(s, p))
    if (a === 'availability-no-shows' && !b) return done(await availabilityNoShows(s, p))
    if (a === 'availability-profile' && !b) return done(await availabilityProfile(s))
    if (a === 'availability-users' && !b) return done(await availabilityUsers(s))
    if (a === 'driver-profile' && !b) return done(await driverProfile(s))
    if (a === 'driver-users' && !b) return done(await driverUsers(s))
    if (a === 'inventory-config' && !b) return done(await inventoryConfig(s))
    if (a === 'recipient-products' && !b) return done(await recipientProducts(s))
    if (a === 'ops-bookings' && b) return done(await opsDetail(s, b))
    if (a === 'users') return done(await listUsers(s))
    if (a === 'closings' && b === 'preview') return done(await monthReport(s, p, 'month_report'))
    if (a === 'closings' && b === 'drift') return done(await monthReport(s, p, 'closing_drift'))
    if (a === 'quotes' && b && c === 'pdf') return done(await quotePdf(s, b))
    if (a === 'quotes' && b && !c) return done(await quoteDetail(s, b))
    if (a === 'customers' && b && !c) return done(await customerDetail(s, b))
    if (a === 'customer-segments' && !b) return done(await customerSegments(s))
    if (a === 'auto-cross-sell' && !b) return done(await autoCrossSellGet(s))
    if (a === 'auto-rebuy' && !b) return done(await autoCrossSellGet(s, 'rebuy'))
    if (a === 'crm-funnel' && !b) return done(await crmFunnel(s, p))
    if (a === 'status-board' && !b) return done(await statusBoard(s, p))
    if (a === 'today' && !b) return done(await crmToday(s, p))
    if (a === 'team' && !b) return done(await crmTeam(s))
    if (a === 'tasks' && !b) return done(await tasksList(s, p))
    if (a === 'team-month' && !b) return done(await teamMonth(s, p))
    if (a === 'referrals' && !b) return done(await referralsBoard(s))
    if (a === 'ai-status' && !b) return done(await aiStatus(s))
    if (a === 'ai-usage' && !b) return done(await aiUsage(s))
    if (a === 'craby' && b === 'status' && !c) return done(await crabyStatus(s))
    if (a === 'craby' && b === 'briefing' && !c) return done(await crabyBriefing(s))
    if (a === 'craby' && b === 'actions' && !c) return done(await crabyActionsRecent(s))
    if (a === 'sc-card' && !b) return done(await cardSummary(s))
    if (a === 'telegram' && !b) return done(await telegramAdmin(s))
    if (a === 'telegram' && b === 'me' && !c) return done(await telegramMe(s))
    if (a === 'whatsapp' && !b) return done(await whatsappAdmin(s))
    if (a === 'whatsapp' && b === 'me' && !c) return done(await whatsappMe(s))
    if (a === 'reviews' && !b) return done(await reviewsSummary(s, p))
    if (a === 'bookings' && b) return done(await bookingDetail(s, b))
    if (a === 'settlements' && b && c === 'pdf' && !parts[3]) return done(await settlementPdf(s, b))
    if (a === 'settlements' && b && !c) return done(await settlementDetail(s, b))
    if (a && !b && Object.hasOwn(LISTS, a)) return done(await listResource(s, a, p))
    throw new ApiError(404, 'not_found')
  })
}

export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    const url = new URL(request.url)
    const parts = (url.searchParams.get('route') ?? '').split('/').filter(Boolean)
    const [a, b, c] = parts

    if (a === 'auth' && b === 'login') return login(request)
    // El aviso del bot de Telegram: no viene de un navegador ni trae sesión; lo autentica el secreto de Telegram (handler.ts).
    if (a === 'telegram' && b === 'webhook' && !c) return telegramWebhook(request)
    // El aviso de Meta para Copiloto en WhatsApp: tampoco trae sesión; lo autentica la firma con el secreto de la app (whatsapp/handler.ts).
    if (a === 'whatsapp' && b === 'webhook' && !c) return whatsappWebhook(request)
    if (a === 'auth' && b === 'logout') {
      assertCsrf(request)
      await revokeCurrentSession(request)
      return withCookies(json({ ok: true }), clearCookies())
    }
    assertCsrf(request)
    const s = await requireSession(request)
    // Foto de un producto: el cuerpo es el JPG (binario, hasta 2 MB), no JSON; se atiende antes de leerlo como JSON.
    if (a === 'products' && b && c === 'photo' && !parts[3]) return withCookies(await uploadProductPhoto(s, b, request), s.setCookies)
    if (a === 'quote-photos' && !b) return withCookies(await uploadQuotePhoto(s, request), s.setCookies)
    // Imagen (el QR) de una cuenta para recibir: también binaria.
    if (a === 'transfer-accounts' && b && c === 'image' && !parts[3]) return withCookies(await uploadTransferAccountImage(s, b, request), s.setCookies)
    const body = await readBody(request)
    const done = (res: Response) => withCookies(res, s.setCookies)

    if (a === 'rpc' && b) return done(await callRpc(s, b, body, request))
    // Enviar la cotización desde el panel: también se anota la red del asesor (ver api/_lib/quoteTeamIp.ts).
    if (a === 'quotes' && b && (c === 'send' || c === 'send-pdf' || c === 'send-template') && !parts[3]) waitUntil(rememberTeamIp(b, request))
    if (a === 'payment-gateway' && b === 'template' && !c) return done(await paymentGatewayCreateTemplate(s))
    if (a === 'quotes' && b && c === 'send' && !parts[3]) return done(await quoteSend(s, b, body))
    if (a === 'quotes' && b && c === 'send-pdf' && !parts[3]) return done(await quoteSendPdf(s, b))
    if (a === 'quotes' && b && c === 'reopen' && !parts[3]) return done(await quoteReopen(s, b))
    if (a === 'quotes' && b && c === 'chat' && !parts[3]) return done(await quoteConnectChat(s, b, body))
    if (a === 'quotes' && b && c === 'delete-test' && !parts[3]) return done(await quoteDeleteTest(s, b, body))
    if (a === 'quotes' && b && c === 'cancel-notice' && !parts[3]) return done(await quoteCancelNotice(s, b))
    if (a === 'quotes' && b && c === 'confirm-reminder' && !parts[3]) return done(await quoteConfirmReminder(s, b))
    if (a === 'quotes' && b && c === 'send-template' && !parts[3]) return done(await quoteSendTemplate(s, b))
    if (a === 'bookings' && b && c === 'cancel-notice' && !parts[3]) return done(await bookingCancelNotice(s, b))
    if (a === 'whatsapp' && b === 'test') return done(await whatsappTest(s, body))
    if (a === 'prospects' && b && c === 'send' && !parts[3]) return done(await prospectSend(s, b, body))
    if (a === 'chat-send' && !b) return done(await chatSend(s, body))
    if (a === 'chat-open' && !b) return done(await chatOpen(s, body))
    if (a === 'chat-radar' && b === 'dismiss' && !c) return done(await chatRadarDismiss(s, body))
    if (a === 'chat-radar' && b === 'label' && !c) return done(await chatRadarSetLabel(s, body))
    if (a === 'ads-sale-lead' && b && !c) return done(await leadOriginSave(s, b, body))
    if (a === 'auto-cross-sell' && !b) return done(await autoCrossSellSave(s, body))
    if (a === 'auto-rebuy' && !b) return done(await autoCrossSellSave(s, body, 'rebuy'))
    if (a === 'review-settings' && !b) return done(await saveReviewSettings(s, body))
    if (a === 'auto-cross-sell' && b === 'preview' && !c) return done(await autoCrossSellPreview(s, body))
    if (a === 'auto-cross-sell' && b === 'run' && !c) return done(await autoCrossSellRun(s))
    if (a === 'auto-rebuy' && b === 'preview' && !c) return done(await autoCrossSellPreview(s, body, 'rebuy'))
    if (a === 'ai-assist' && !b) return done(await aiSuggest(s, body))
    if (a === 'craby' && b === 'ask' && !c) return done(await crabyAsk(s, body))
    if (a === 'craby' && b === 'actions' && c && parts[3] === 'confirm' && !parts[4]) return done(await crabyActionConfirm(s, c))
    if (a === 'craby' && b === 'actions' && c && parts[3] === 'cancel' && !parts[4]) return done(await crabyActionCancel(s, c))
    if (a === 'sc-card' && b === 'remove-old-fields' && !c) return done(await cardRemoveOldFields(s))
    if (a === 'sc-card' && b === 'test' && !c) return done(await cardTest(s, body))
    if (a === 'telegram' && b === 'connect' && !c) return done(await telegramConnect(s))
    if (a === 'telegram' && b === 'code' && !c) return done(await telegramCode(s))
    if (a === 'telegram' && b === 'unlink' && !c) return done(await telegramUnlink(s, body))
    if (a === 'whatsapp' && b === 'connect' && !c) return done(await whatsappConnect(s))
    if (a === 'whatsapp' && b === 'code' && !c) return done(await whatsappCode(s))
    if (a === 'whatsapp' && b === 'unlink' && !c) return done(await whatsappUnlink(s, body))
    if (a === 'auto-rebuy' && b === 'run' && !c) return done(await autoCrossSellRun(s, 'rebuy'))
    if (a === 'campaigns' && !b) return done(await campaignCreate(s, body))
    if (a === 'campaigns' && b === 'preview' && !c) return done(await campaignPreview(s, body))
    if (a === 'campaigns' && b === 'test' && !c) return done(await campaignTest(s, body))
    if (a === 'campaigns' && b && c === 'template') return done(await campaignChangeTemplate(s, b, body))
    if (a === 'campaigns' && b && c === 'pace') return done(await campaignChangePace(s, b, body))
    if (a === 'campaigns' && b && c) return done(await campaignAction(s, b, c))
    if (a === 'campaign-contacts' && b === 'import' && !c) return done(await campaignImport(s, body))
    if (a === 'campaign-contacts' && b && c === 'delete') return done(await campaignContactDelete(s, b))
    if (a === 'campaign-imports' && b && c === 'delete') return done(await campaignImportDelete(s, b))
    if (a === 'campaign-optouts' && !b) return done(await campaignOptoutAdd(s, body))
    if (a === 'campaign-optouts' && b === 'remove' && !c) return done(await campaignOptoutRemove(s, body))
    if (a === 'campaign-settings' && !b) return done(await campaignSettingsSave(s, body))
    if (a === 'campaign-settings' && b === 'connect' && !c) return done(await campaignConnectHook(s))
    if (a === 'campaign-settings' && b === 'inbox' && !c) return done(await campaignInboxConnect(s, body))
    if (a === 'campaign-settings' && b === 'inbox-move' && !c) return done(await campaignInboxMoveSent(s))
    if (a === 'ads-report' && b === 'settings' && !c) return done(await adsReportSave(s, body))
    if (a === 'ads-report' && b === 'send' && !c) return done(await adsReportSend(s, body))
    if (a === 'custom-reports' && !b) return done(await customReportCreate(s, body))
    if (a === 'custom-reports' && b && c === 'delete') return done(await customReportDelete(s, b))
    if (a === 'custom-reports' && b && c === 'send') return done(await customReportSend(s, b))
    if (a === 'custom-reports' && b && c === 'recipients') return done(await customRecipientCreate(s, b, body))
    if (a === 'custom-reports' && b && !c) return done(await customReportUpdate(s, b, body))
    if (a === 'custom-report-recipients' && b && c === 'delete') return done(await customRecipientDelete(s, b))
    if (a === 'custom-report-recipients' && b && c === 'test') return done(await customRecipientTest(s, b))
    if (a === 'custom-report-recipients' && b && c === 'relink') return done(await customRecipientRelink(s, b))
    if (a === 'custom-report-recipients' && b && !c) return done(await customRecipientUpdate(s, b, body))
    if (a === 'whatsapp-templates' && !b) return done(await saveWhatsappTemplates(s, body))
    if (a === 'whatsapp-templates' && b === 'pay-choice' && !c) return done(await createPayChoiceFromPanel(s))
    if (a === 'transfer-accounts' && !b) return done(await createTransferAccount(s, body))
    if (a === 'transfer-accounts' && b === 'settings' && !c) return done(await saveTransferSettings(s, body))
    if (a === 'transfer-accounts' && b && c === 'delete' && !parts[3]) return done(await deleteTransferAccount(s, b))
    if (a === 'transfer-accounts' && b && c === 'image' && parts[3] === 'delete') return done(await deleteTransferAccountImage(s, b))
    if (a === 'transfer-accounts' && b && !c) return done(await updateTransferAccount(s, b, body))
    const recipients = moduleOf(a)
    if (recipients && !b) return done(await createRecipient(recipients, s, body))
    if (recipients && b === 'import' && !c) return done(await importRecipients(recipients, s))
    if (recipients && b && c === 'delete') return done(await deleteRecipient(recipients, s, b))
    if (recipients && b && c === 'test') return done(await testRecipient(recipients, s, b))
    if (recipients && b && !c) return done(await updateRecipient(recipients, s, b, body))
    if (a === 'bookings' && b === 'delete') return done(await deleteBookings(s, body))
    if (a === 'bookings' && b === 'confirm-online') return done(await confirmOnlinePayment(s, body))
    if (a === 'products' && b && c === 'photo' && parts[3] === 'delete') return done(await deleteProductPhoto(s, b))
    if (a === 'providers' && !b) return done(await saveProvider(s, body))
    if (a === 'rules' && !b) return done(await createRule(s, body))
    if (a === 'rules' && b && c === 'deactivate') return done(await deactivateRule(s, b))
    if (a === 'integrations' && b === 'resolve-all' && !c) return done(await resolveAllIntegrations(s))
    if (a === 'integrations' && b && c === 'resolve') return done(await resolveIntegration(s, b))
    if (a === 'users' && !b) return done(await createUser(s, body))
    if (a === 'users' && b && c === 'delete') return done(await deleteUser(s, b))
    if (a === 'users' && b) return done(await updateUser(s, b, body))
    if (a === 'sheets' && b === 'import') return done(await sheetsImport(s, body))
    if (a === 'sheets' && b === 'sync-manual') return done(await syncManualSales(s))
    if (a === 'leads-sync' && b === 'run' && !c) return done(await runLeadsSync(s))
    if (a === 'changelog' && b === 'sync' && !c) return done(await runChangelogSync(s))
    throw new ApiError(404, 'not_found')
  })
}
