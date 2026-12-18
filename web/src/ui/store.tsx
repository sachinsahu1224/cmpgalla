import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { bankAccountsOf, emptyPortal, type Buyer, type Invoice, type Product, type SandboxSecrets, type Settings, defaultSettings } from './model'
import { deactivateBuyer, deactivateGrain, finaliseBill, invoiceFromApi, loadDesk, loginApi, logoutApi, pushSandboxCompany, requestSandboxPortal, restoreApi, saveBill, saveBuyer, saveGrain, settingsFromCompany, type InvoiceExtras } from './sandboxApi'

const PREFS_KEY = 'galla.ui.prefs'
const EXTRAS_KEY = 'galla.invoice.extras'

type Session = { username: string; name: string }

type Prefs = { logoDataUrl: string; bankAccounts: Settings['bankAccounts'] }

type Persisted = {
  session: Session | null
  settings: Settings
  customers: Buyer[]
  products: Product[]
  invoices: Invoice[]
  ready: boolean
}

type Store = Persisted & {
  login: (username: string, password: string) => Promise<string | null>
  logout: () => void
  saveSettings: (settings: Settings, secrets: SandboxSecrets) => Promise<string | null>
  saveCustomer: (customer: Buyer) => Promise<string | null>
  deleteCustomer: (id: string) => Promise<string | null>
  saveProduct: (product: Product) => Promise<string | null>
  deleteProduct: (id: string) => Promise<string | null>
  saveInvoice: (invoice: Invoice) => Promise<Invoice>
  deleteInvoice: (id: string) => Promise<string | null>
  confirmInvoice: (id: string) => Promise<string | null>
  requestEinvoice: (id: string) => Promise<void>
  requestEway: (id: string) => Promise<void>
}

const BillingContext = createContext<Store | null>(null)

const emptyDesk = (): Persisted => ({
  session: null,
  settings: defaultSettings,
  customers: [],
  products: [],
  invoices: [],
  ready: false,
})

function readPrefs(): Prefs {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) || '') as Prefs
    return {
      logoDataUrl: parsed.logoDataUrl || '',
      bankAccounts: Array.isArray(parsed.bankAccounts) ? parsed.bankAccounts : [],
    }
  } catch {
    return { logoDataUrl: '', bankAccounts: [] }
  }
}

function writePrefs(settings: Settings) {
  const prefs: Prefs = { logoDataUrl: settings.logoDataUrl, bankAccounts: settings.bankAccounts }
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
}

function withPrefs(settings: Settings): Settings {
  const prefs = readPrefs()
  return {
    ...settings,
    logoDataUrl: prefs.logoDataUrl,
    bankAccounts: prefs.bankAccounts.length ? prefs.bankAccounts : bankAccountsOf(settings),
  }
}

function readExtras(): Record<string, Partial<InvoiceExtras>> {
  try {
    const parsed = JSON.parse(localStorage.getItem(EXTRAS_KEY) || '{}') as Record<string, Partial<InvoiceExtras>>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function rememberExtras(invoice: Invoice) {
  const id = String(invoice.serverInvoiceId || (/^\d+$/.test(invoice.id) ? invoice.id : ''))
  if (!id) return
  const extras = readExtras()
  extras[id] = {
    tokenNo: invoice.tokenNo,
    shipToDifferent: invoice.shipToDifferent,
    shipAddress: invoice.shipAddress,
    shipCity: invoice.shipCity,
    shipPincode: invoice.shipPincode,
    shipStateName: invoice.shipStateName,
    shipStateCode: invoice.shipStateCode,
    paymentTerms: invoice.paymentTerms,
    referenceDate: invoice.referenceDate,
    otherReferences: invoice.otherReferences,
    receiptPlace: invoice.receiptPlace,
    loadingPlace: invoice.loadingPlace,
    dischargePlace: invoice.dischargePlace,
    deliveryTerms: invoice.deliveryTerms,
    brokerName: invoice.brokerName,
    bankAccountId: invoice.bankAccountId,
    bardanaName: invoice.bardanaName,
    bardanaBags: invoice.bardanaBags,
    additionalCharges: invoice.additionalCharges,
    transporterPhone: invoice.transporterPhone,
  }
  localStorage.setItem(EXTRAS_KEY, JSON.stringify(extras))
}

function failure(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

export function BillingProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Persisted>(emptyDesk)

  useEffect(() => {
    let live = true
    void restoreApi().then(async (session) => {
      if (!live) return
      if (!session) {
        setState((current) => ({ ...current, ready: true }))
        return
      }
      try {
        const desk = await loadDesk(readExtras())
        if (!live) return
        setState({ session, settings: withPrefs(desk.settings), customers: desk.customers, products: desk.products, invoices: desk.invoices, ready: true })
      } catch {
        if (live) setState((current) => ({ ...current, session, ready: true }))
      }
    })
    return () => {
      live = false
    }
  }, [])

  const store = useMemo<Store>(() => ({
    ...state,
    login: async (username, password) => {
      if (!username.trim() || !password) return 'Enter the username and password.'
      try {
        const session = await loginApi(username, password)
        const desk = await loadDesk(readExtras())
        setState({ session, settings: withPrefs(desk.settings), customers: desk.customers, products: desk.products, invoices: desk.invoices, ready: true })
        return null
      } catch (error) {
        return failure(error, 'Sign in failed.')
      }
    },
    logout: () => {
      logoutApi()
      setState({ ...emptyDesk(), ready: true })
    },
    saveSettings: async (settings, secrets) => {
      writePrefs(settings)
      setState((current) => ({ ...current, settings }))
      try {
        const saved = await pushSandboxCompany(settings, secrets)
        setState((current) => ({ ...current, settings: withPrefs(settingsFromCompany(saved)) }))
        return null
      } catch (error) {
        return failure(error, 'Company settings were not saved on the server.')
      }
    },
    saveCustomer: async (customer) => {
      if (!customer.name.trim()) return 'Enter the customer name.'
      try {
        const saved = await saveBuyer({ ...customer, gstin: customer.gstin.toUpperCase() })
        setState((current) => ({
          ...current,
          customers: current.customers.some((row) => row.id === saved.id)
            ? current.customers.map((row) => row.id === saved.id ? saved : row)
            : [...current.customers, saved],
        }))
        return null
      } catch (error) {
        return failure(error, 'The customer was not saved.')
      }
    },
    deleteCustomer: async (id) => {
      const customer = state.customers.find((row) => row.id === id)
      if (!customer) return null
      try {
        await deactivateBuyer(customer)
        setState((current) => ({ ...current, customers: current.customers.filter((row) => row.id !== id) }))
        return null
      } catch (error) {
        return failure(error, 'The customer was not removed.')
      }
    },
    saveProduct: async (product) => {
      try {
        const saved = await saveGrain(product)
        setState((current) => ({
          ...current,
          products: current.products.some((row) => row.id === saved.id)
            ? current.products.map((row) => row.id === saved.id ? saved : row)
            : [...current.products, saved],
        }))
        return null
      } catch (error) {
        return failure(error, 'The product was not saved.')
      }
    },
    deleteProduct: async (id) => {
      const product = state.products.find((row) => row.id === id)
      if (!product) return null
      try {
        await deactivateGrain(product)
        setState((current) => ({ ...current, products: current.products.filter((row) => row.id !== id) }))
        return null
      } catch (error) {
        return failure(error, 'The product was not removed.')
      }
    },
    saveInvoice: async (invoice) => {
      rememberExtras(invoice)
      const row = await saveBill(invoice)
      const saved = invoiceFromApi(row, state.settings, readExtras()[String(row.id)])
      setState((current) => ({
        ...current,
        invoices: [saved, ...current.invoices.filter((item) => item.id !== invoice.id && item.id !== saved.id)],
      }))
      return saved
    },
    deleteInvoice: async () => 'Bills saved on the server are not deleted.',
    confirmInvoice: async (id) => {
      const invoice = state.invoices.find((row) => row.id === id)
      if (!invoice?.serverInvoiceId) return 'Save the bill before confirming it.'
      try {
        const row = await finaliseBill(invoice.serverInvoiceId)
        const saved = invoiceFromApi(row, state.settings, readExtras()[String(row.id)])
        setState((current) => ({
          ...current,
          invoices: current.invoices.map((item) => item.id === id || item.id === saved.id ? saved : item),
        }))
        return null
      } catch (error) {
        return failure(error, 'The bill was not confirmed.')
      }
    },
    requestEinvoice: async (id) => {
      const invoice = state.invoices.find((row) => row.id === id)
      if (!invoice) return
      try {
        const outcome = await requestSandboxPortal('einvoice', invoice, state.settings, state.customers)
        setState((current) => ({
          ...current,
          invoices: current.invoices.map((row) => row.id === id ? { ...row, serverInvoiceId: outcome.serverInvoiceId, einvoice: outcome.portal } : row),
        }))
      } catch (error) {
        const message = failure(error, 'The e-invoice request failed. No IRN was stored.')
        setState((current) => ({
          ...current,
          invoices: current.invoices.map((row) => row.id === id ? { ...row, einvoice: { ...emptyPortal(), status: 'ERROR', message } } : row),
        }))
      }
    },
    requestEway: async (id) => {
      const invoice = state.invoices.find((row) => row.id === id)
      if (!invoice) return
      try {
        const outcome = await requestSandboxPortal('eway', invoice, state.settings, state.customers)
        setState((current) => ({
          ...current,
          invoices: current.invoices.map((row) => row.id === id ? { ...row, serverInvoiceId: outcome.serverInvoiceId, eway: outcome.portal } : row),
        }))
      } catch (error) {
        const message = failure(error, 'The e-way request failed. No e-way number was stored.')
        setState((current) => ({
          ...current,
          invoices: current.invoices.map((row) => row.id === id ? { ...row, eway: { ...emptyPortal(), status: 'ERROR', message } } : row),
        }))
      }
    },
  }), [state])

  return <BillingContext.Provider value={store}>{children}</BillingContext.Provider>
}

export function useBilling() {
  const store = useContext(BillingContext)
  if (!store) throw new Error('Billing store is missing')
  return store
}

export function useInvoice(id: string | undefined) {
  const { invoices } = useBilling()
  return invoices.find((invoice) => invoice.id === id) ?? null
}
