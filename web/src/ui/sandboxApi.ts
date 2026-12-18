import { acceptedIrn, blankInvoice, defaultSettings, emptyPortal, partyOf, type Buyer, type Invoice, type PortalResult, type PortalStatus, type Product, type SandboxSecrets, type Settings, type TransportMode, type Unit } from './model'

const TOKEN_KEY = 'galla.token'

function apiUrl(path: string) {
  const base = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
  return `${base}${path}`
}

function apiDownMessage() {
  const base = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
  return base ? `Billing API is not reachable at ${base}.` : 'Billing API is not running on port 4000.'
}

type CompanyRow = {
  legalName: string
  tradeName: string
  gstin: string
  pan: string | null
  address: string
  city: string
  pincode: string
  stateName: string
  stateCode: string
  phone: string | null
  email: string | null
  bankName: string | null
  accountNo: string | null
  ifsc: string | null
  branch: string | null
  integrationMode: string
  shortageMode: string
  bardanaMode: string
  bardanaRate: string
  irpClientId: string | null
  irpUsername: string | null
  ewbClientId: string | null
  ewbUsername: string | null
  irpClientSecretSet: boolean
  irpPasswordSet: boolean
  irpPublicKeySet: boolean
  ewbClientSecretSet: boolean
  ewbPasswordSet: boolean
  ewbPublicKeySet: boolean
}

type CustomerApi = {
  id: number
  name: string
  gstin: string | null
  address: string
  city: string
  pincode: string
  stateName: string
  stateCode: string
  active?: boolean
}

type HsnApi = { id: number; code: string; description: string; gstRate: string }

type ProductApi = {
  id: number
  name: string
  gstRate: string
  active?: boolean
  hsn: { code: string } | null
}

type InvoiceItemApi = {
  id: number
  description: string
  hsnCode: string
  gstRate: string
  quantity: string
  quantityUnit: string
  rate: string
  rateUnit: string
  discount: string
}

type InvoiceApi = {
  id: number
  number: string
  invoiceDate: string
  status: string
  customerId: number
  placeOfSupply: string
  transporterName: string | null
  transporterGstId: string | null
  vehicleNo: string | null
  transportMode: string
  distanceKm: number | null
  lrNumber: string | null
  items: InvoiceItemApi[]
  einvoice: PortalRecord | null
  eway: PortalRecord | null
}

export type InvoiceExtras = Pick<Invoice, 'tokenNo' | 'shipToDifferent' | 'shipAddress' | 'shipCity' | 'shipPincode' | 'shipStateName' | 'shipStateCode' | 'paymentTerms' | 'referenceDate' | 'otherReferences' | 'receiptPlace' | 'loadingPlace' | 'dischargePlace' | 'deliveryTerms' | 'brokerName' | 'bankAccountId' | 'bardanaName' | 'bardanaBags' | 'additionalCharges' | 'transporterPhone'>

type HsnRow = { code: string }

type PortalRecord = {
  status?: string
  portalMessage?: string | null
  irn?: string | null
  ackNo?: string | null
  ackDate?: string | null
  ewayNo?: string | null
  validUpto?: string | null
  generatedAt?: string | null
  signedQr?: string | null
}

export function applyCompanyFlags(settings: Settings, company: CompanyRow): Settings {
  return {
    ...settings,
    irpClientId: company.irpClientId ?? settings.irpClientId,
    irpUsername: company.irpUsername ?? settings.irpUsername,
    ewbClientId: company.ewbClientId ?? settings.ewbClientId,
    ewbUsername: company.ewbUsername ?? settings.ewbUsername,
    irpClientSecretSet: company.irpClientSecretSet,
    irpPasswordSet: company.irpPasswordSet,
    irpPublicKeySet: company.irpPublicKeySet,
    ewbClientSecretSet: company.ewbClientSecretSet,
    ewbPasswordSet: company.ewbPasswordSet,
    ewbPublicKeySet: company.ewbPublicKeySet,
  }
}

export async function readSandboxCompany() {
  try {
    await ensureSession()
    return await request<CompanyRow>('/api/company')
  } catch {
    return null
  }
}

export async function pushSandboxCompany(settings: Settings, secrets: SandboxSecrets) {
  await ensureSession()
  const current = await request<CompanyRow>('/api/company')
  return request<CompanyRow>('/api/company', {
    method: 'PUT',
    body: {
      legalName: settings.legalName,
      tradeName: settings.tradeName,
      gstin: settings.gstin,
      pan: settings.pan,
      address: settings.address,
      city: settings.city,
      pincode: settings.pincode,
      stateName: settings.stateName,
      stateCode: settings.stateCode,
      phone: settings.phone,
      email: settings.email,
      bankName: settings.bankName,
      accountNo: settings.accountNo,
      ifsc: settings.ifsc,
      branch: settings.branch,
      gstEnv: 'SANDBOX',
      integrationMode: settings.integrationMode,
      shortageMode: current.shortageMode,
      bardanaMode: current.bardanaMode,
      bardanaRate: current.bardanaRate,
      irpClientId: settings.irpClientId.trim(),
      irpUsername: settings.irpUsername.trim(),
      ewbClientId: settings.ewbClientId.trim(),
      ewbUsername: settings.ewbUsername.trim(),
      irpClientSecret: secrets.irpClientSecret.trim(),
      irpPassword: secrets.irpPassword.trim(),
      irpPublicKey: secrets.irpPublicKey.trim(),
      ewbClientSecret: secrets.ewbClientSecret.trim(),
      ewbPassword: secrets.ewbPassword.trim(),
      ewbPublicKey: secrets.ewbPublicKey.trim(),
    },
  })
}

export async function requestSandboxPortal(kind: 'einvoice' | 'eway', invoice: Invoice, settings: Settings, customers: Buyer[]) {
  const buyer = customers.find((row) => row.id === invoice.buyerId)
  if (!buyer) throw new Error('Select a buyer before sending the bill to the sandbox.')
  await pushSandboxCompany(settings, {
    irpClientSecret: '',
    irpPassword: '',
    irpPublicKey: '',
    ewbClientSecret: '',
    ewbPassword: '',
    ewbPublicKey: '',
  })
  const customerId = await ensureCustomer(buyer)
  for (const line of invoice.lines) {
    await ensureHsn(line.hsn, line.description, money(String(line.gstRate)))
  }
  const saved = await ensureInvoice(invoice, customerId)
  if (saved.status === 'DRAFT') await request(`/api/invoices/${saved.id}/finalise`, { method: 'POST', body: {} })
  const record = await request<PortalRecord>(`/api/invoices/${saved.id}/${kind}`, { method: 'POST', body: { retry: true } })
  return { serverInvoiceId: saved.id, portal: toPortal(record) }
}

function toPortal(record: PortalRecord): PortalResult {
  const irn = acceptedIrn(record.irn ?? '')
  return {
    ...emptyPortal(),
    status: portalStatus(record.status),
    message: record.portalMessage || '',
    irn,
    ackNo: irn ? text(record.ackNo) : '',
    ackDate: irn ? text(record.ackDate) : '',
    ewayNo: text(record.ewayNo),
    validUpto: text(record.validUpto),
    generatedAt: text(record.generatedAt),
    signedQr: irn ? text(record.signedQr) : '',
  }
}

function portalStatus(value: string | undefined): PortalStatus {
  if (value === 'MOCK' || value === 'NOT_APPLICABLE' || value === 'NOT_SENT' || value === 'FAILED' || value === 'GENERATED' || value === 'PENDING' || value === 'CANCELLED') return value
  return 'ERROR'
}

async function ensureCustomer(buyer: Buyer) {
  const rows = await request<CustomerApi[]>('/api/customers')
  const existing = rows.find((row) => (row.gstin || '').toUpperCase() === buyer.gstin.toUpperCase())
    ?? rows.find((row) => row.name.toLowerCase() === buyer.name.toLowerCase())
  const body = {
    name: buyer.name,
    address: buyer.address,
    city: buyer.city,
    pincode: buyer.pincode,
    gstin: buyer.gstin,
    stateName: buyer.stateName,
    stateCode: buyer.stateCode,
    mobile: '',
    email: '',
    openingBalance: '0.00',
    creditLimit: '0.00',
    paymentTerms: '',
    active: true,
  }
  if (existing) return existing.id
  const created = await request<CustomerApi>('/api/customers', { method: 'POST', body })
  return created.id
}

async function ensureHsn(code: string, description: string, gstRate: string) {
  const rows = await request<HsnRow[]>('/api/hsn')
  if (rows.some((row) => row.code === code)) return
  try {
    await request('/api/hsn', { method: 'POST', body: { code, description: description.trim() || code, gstRate } })
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes('already')) return
    throw error
  }
}

async function ensureInvoice(invoice: Invoice, customerId: number) {
  const body = invoiceBody(invoice, customerId)
  if (invoice.serverInvoiceId) {
    try {
      const existing = await request<InvoiceApi>(`/api/invoices/${invoice.serverInvoiceId}`)
      if (existing.status !== 'DRAFT') return existing
      return request<InvoiceApi>(`/api/invoices/${existing.id}`, { method: 'PUT', body })
    } catch {
      // The saved server id is gone. Create the bill again.
    }
  }
  try {
    return await request<InvoiceApi>('/api/invoices', { method: 'POST', body })
  } catch (error) {
    if (!(error instanceof Error) || !error.message.toLowerCase().includes('already used')) throw error
    const rows = await request<InvoiceApi[]>(`/api/invoices?search=${encodeURIComponent(invoice.number)}`)
    const match = rows.find((row) => row.number === invoice.number)
    if (!match) throw error
    return match
  }
}

function invoiceBody(invoice: Invoice, customerId: number) {
  const distance = Number(invoice.distanceKm || '0')
  return {
    number: invoice.number,
    invoiceDate: invoice.date,
    customerId,
    placeOfSupply: invoice.placeOfSupply,
    lines: invoice.lines.map((line) => ({
      description: line.description,
      hsnCode: line.hsn,
      bags: '0.00',
      quantity: qty(line.quantity),
      quantityUnit: line.quantityUnit,
      rate: money(line.rate),
      rateUnit: line.rateUnit,
      discount: money(line.discount || '0'),
      shortageQty: '0.000',
      bardanaAmount: '0.00',
    })),
    transporterName: invoice.transporterName,
    transporterGstId: invoice.transporterId,
    vehicleNo: invoice.vehicleNo,
    transportMode: invoice.transportMode,
    distanceKm: Number.isFinite(distance) ? Math.round(distance) : 0,
    lrNumber: invoice.lrNo,
  }
}

function money(value: string) {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount.toFixed(2) : '0.00'
}

function qty(value: string) {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount.toFixed(3) : '0.000'
}

function text(value: string | null | undefined) {
  return (value || '').trim()
}

async function ensureSession() {
  const token = localStorage.getItem(TOKEN_KEY)
  if (token) {
    let me: Response
    try {
      me = await fetch(apiUrl('/api/auth/me'), { headers: { Authorization: `Bearer ${token}` } })
    } catch {
      throw new Error(apiDownMessage())
    }
    if (me.ok) return
    localStorage.removeItem(TOKEN_KEY)
  }
  const data = await request<{ token: string }>('/api/auth/login', {
    method: 'POST',
    body: { username: 'admin', password: 'Admin@123' },
  })
  localStorage.setItem(TOKEN_KEY, data.token)
}

async function request<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (init?.body !== undefined) headers['Content-Type'] = 'application/json'
  const token = localStorage.getItem(TOKEN_KEY)
  if (token) headers.Authorization = `Bearer ${token}`
  let response: Response
  try {
    response = await fetch(apiUrl(path), {
      method: init?.method ?? 'GET',
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    })
  } catch {
    throw new Error(apiDownMessage())
  }
  const data = await response.json().catch(() => ({})) as { error?: string }
  if (!response.ok) throw new Error(data.error || 'The API request failed.')
  return data as T
}

export async function loginApi(username: string, password: string) {
  const data = await request<{ token: string; user: { username: string; fullName: string } }>('/api/auth/login', {
    method: 'POST',
    body: { username: username.trim(), password },
  })
  localStorage.setItem(TOKEN_KEY, data.token)
  return { username: data.user.username, name: data.user.fullName }
}

export function logoutApi() {
  localStorage.removeItem(TOKEN_KEY)
}

export async function restoreApi() {
  if (!localStorage.getItem(TOKEN_KEY)) return null
  try {
    const me = await request<{ username: string; fullName: string }>('/api/auth/me')
    return { username: me.username, name: me.fullName }
  } catch {
    localStorage.removeItem(TOKEN_KEY)
    return null
  }
}

export function settingsFromCompany(company: CompanyRow): Settings {
  const bankName = company.bankName ?? ''
  const accountNo = company.accountNo ?? ''
  const ifsc = company.ifsc ?? ''
  const branch = company.branch ?? ''
  const mode = company.integrationMode === 'SANDBOX' || company.integrationMode === 'PRODUCTION' ? company.integrationMode : 'MOCK'
  return applyCompanyFlags({
    ...defaultSettings,
    legalName: company.legalName,
    tradeName: company.tradeName,
    gstin: company.gstin,
    pan: company.pan ?? '',
    address: company.address,
    city: company.city,
    pincode: company.pincode,
    stateName: company.stateName,
    stateCode: company.stateCode,
    phone: company.phone ?? '',
    email: company.email ?? '',
    bankName,
    accountNo,
    ifsc,
    branch,
    bankAccounts: bankName || accountNo ? [{ id: 'server-bank', bankName: bankName || 'Bank', accountNo, ifsc, branch }] : defaultSettings.bankAccounts,
    integrationMode: mode,
  }, company)
}

export function invoiceFromApi(row: InvoiceApi, settings: Settings, extra?: Partial<InvoiceExtras>): Invoice {
  const draft = blankInvoice(row.invoiceDate)
  return {
    ...draft,
    tokenNo: extra?.tokenNo ?? '',
    shipToDifferent: Boolean(extra?.shipToDifferent),
    shipAddress: extra?.shipAddress ?? '',
    shipCity: extra?.shipCity ?? '',
    shipPincode: extra?.shipPincode ?? '',
    shipStateName: extra?.shipStateName ?? '',
    shipStateCode: extra?.shipStateCode ?? '',
    paymentTerms: extra?.paymentTerms ?? '',
    referenceDate: extra?.referenceDate ?? '',
    otherReferences: extra?.otherReferences ?? '',
    receiptPlace: extra?.receiptPlace ?? '',
    loadingPlace: extra?.loadingPlace ?? '',
    dischargePlace: extra?.dischargePlace ?? '',
    deliveryTerms: extra?.deliveryTerms ?? '',
    brokerName: extra?.brokerName ?? '',
    bankAccountId: extra?.bankAccountId || settings.bankAccounts[0]?.id || '',
    bardanaName: extra?.bardanaName || draft.bardanaName,
    bardanaBags: extra?.bardanaBags ?? '',
    additionalCharges: extra?.additionalCharges ?? '',
    transporterPhone: extra?.transporterPhone ?? '',
    id: String(row.id),
    serverInvoiceId: row.id,
    number: row.number,
    date: row.invoiceDate,
    buyerId: String(row.customerId),
    placeOfSupply: row.placeOfSupply,
    status: row.status === 'FINAL' ? 'CONFIRMED' : 'DRAFT',
    lines: row.items.map((item) => ({
      id: String(item.id),
      description: item.description,
      hsn: item.hsnCode,
      gstRate: Number(item.gstRate) || 0,
      quantity: item.quantity,
      quantityUnit: unitOf(item.quantityUnit),
      rate: item.rate,
      rateUnit: unitOf(item.rateUnit),
      discount: item.discount,
    })),
    transporterName: row.transporterName ?? '',
    transporterId: row.transporterGstId ?? '',
    vehicleNo: row.vehicleNo ?? '',
    transportMode: transportOf(row.transportMode),
    distanceKm: row.distanceKm == null ? '' : String(row.distanceKm),
    lrNo: row.lrNumber ?? '',
    seller: partyOf(settings, extra?.bankAccountId),
    einvoice: row.einvoice ? toPortal(row.einvoice) : emptyPortal(),
    eway: row.eway ? toPortal(row.eway) : emptyPortal(),
  }
}

export async function loadDesk(extras: Record<string, Partial<InvoiceExtras>>) {
  await ensureSession()
  const company = await request<CompanyRow>('/api/company')
  const settings = settingsFromCompany(company)
  const customers = (await request<CustomerApi[]>('/api/customers'))
    .filter((row) => row.active !== false)
    .map(toBuyer)
  const products = (await request<ProductApi[]>('/api/products'))
    .filter((row) => row.active !== false)
    .map(toProduct)
  const invoices = (await request<InvoiceApi[]>('/api/invoices'))
    .map((row) => invoiceFromApi(row, settings, extras[String(row.id)]))
  return { settings, customers, products, invoices }
}

export async function saveBuyer(buyer: Buyer) {
  await ensureSession()
  const body = buyerBody(buyer, true)
  const id = numericId(buyer.id)
  const saved = id
    ? await request<CustomerApi>(`/api/customers/${id}`, { method: 'PUT', body })
    : await request<CustomerApi>('/api/customers', { method: 'POST', body })
  return toBuyer(saved)
}

export async function deactivateBuyer(buyer: Buyer) {
  const id = numericId(buyer.id)
  if (!id) return
  await ensureSession()
  await request(`/api/customers/${id}`, { method: 'PUT', body: buyerBody(buyer, false) })
}

export async function saveGrain(product: Product) {
  await ensureSession()
  const hsnId = await hsnIdFor(product)
  const body = { name: product.name.trim(), unit: 'QTL' as const, hsnId, active: true }
  const id = numericId(product.id)
  const saved = id
    ? await request<ProductApi>(`/api/products/${id}`, { method: 'PUT', body })
    : await request<ProductApi>('/api/products', { method: 'POST', body })
  return toProduct(saved)
}

export async function deactivateGrain(product: Product) {
  const id = numericId(product.id)
  if (!id) return
  await ensureSession()
  const hsnId = await hsnIdFor(product)
  await request(`/api/products/${id}`, {
    method: 'PUT',
    body: { name: product.name.trim(), unit: 'QTL', hsnId, active: false },
  })
}

export async function saveBill(invoice: Invoice) {
  const customerId = numericId(invoice.buyerId)
  if (!customerId) throw new Error('Choose a customer saved on the server.')
  await ensureSession()
  for (const line of invoice.lines) {
    await ensureHsn(line.hsn, line.description, money(String(line.gstRate)))
  }
  return ensureInvoice(invoice, customerId)
}

export async function finaliseBill(id: number) {
  await ensureSession()
  return request<InvoiceApi>(`/api/invoices/${id}/finalise`, { method: 'POST', body: {} })
}

function toBuyer(row: CustomerApi): Buyer {
  return {
    id: String(row.id),
    name: row.name,
    gstin: row.gstin ?? '',
    address: row.address,
    city: row.city,
    stateName: row.stateName,
    stateCode: row.stateCode,
    pincode: row.pincode,
  }
}

function buyerBody(buyer: Buyer, active: boolean) {
  return {
    name: buyer.name.trim(),
    address: buyer.address.trim(),
    city: buyer.city.trim(),
    pincode: buyer.pincode.trim(),
    gstin: buyer.gstin.trim().toUpperCase(),
    stateName: buyer.stateName.trim(),
    stateCode: buyer.stateCode.trim(),
    mobile: '',
    email: '',
    openingBalance: '0.00',
    creditLimit: '0.00',
    paymentTerms: '',
    active,
  }
}

function toProduct(row: ProductApi): Product {
  return {
    id: String(row.id),
    name: row.name,
    hsn: row.hsn?.code ?? '',
    gstRate: Number(row.gstRate) || 0,
  }
}

async function hsnIdFor(product: Product) {
  if (product.name.trim().length < 2) throw new Error('Enter the product name.')
  if (!/^\d{4}(\d{2}){0,2}$/.test(product.hsn.trim())) throw new Error('HSN must be 4, 6, or 8 digits.')
  await ensureHsn(product.hsn, product.name, money(String(product.gstRate)))
  const rows = await request<HsnApi[]>('/api/hsn')
  const hsn = rows.find((row) => row.code === product.hsn.trim())
  if (!hsn) throw new Error('That HSN could not be saved.')
  if (Number(hsn.gstRate) !== Number(product.gstRate)) {
    await request(`/api/hsn/${hsn.id}`, {
      method: 'PUT',
      body: { code: hsn.code, description: hsn.description || product.name.trim(), gstRate: money(String(product.gstRate)) },
    })
  }
  return hsn.id
}

function numericId(value: string) {
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : 0
}

function unitOf(value: string): Unit {
  return value === 'KG' ? 'KG' : 'QTL'
}

function transportOf(value: string): TransportMode {
  if (value === 'RAIL' || value === 'AIR' || value === 'SHIP') return value
  return 'ROAD'
}
