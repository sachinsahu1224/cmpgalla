import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

export function invoiceBarcodeText(parts: { gstin: string; number: string; date: string; buyerGstin: string; amount: string }) {
  return ['INV', parts.gstin, parts.number || 'DRAFT', parts.date, parts.buyerGstin, parts.amount].join('|')
}

export function InvoiceBarcode({ value, label }: { value: string; label: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    let live = true
    QRCode.toDataURL(value, { margin: 1, width: 256, errorCorrectionLevel: 'M' }).then((url) => {
      if (live) setSrc(url)
    })
    return () => {
      live = false
    }
  }, [value])
  return (
    <div className="w-[104px] shrink-0 text-center">
      <p className="text-[11px] font-bold leading-none">{label}</p>
      {src ? <img src={src} alt={`${label} barcode`} width={96} height={96} className="mx-auto mt-1 block h-24 w-24" /> : <div className="mx-auto mt-1 h-24 w-24 bg-white" />}
    </div>
  )
}
