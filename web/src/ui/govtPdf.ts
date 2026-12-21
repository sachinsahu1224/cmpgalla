import 'regenerator-runtime/runtime'
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import QRCode from 'qrcode'
import { amountInWords, formatAmount, gstPaise, inWords, toPaise } from './money'
import { acceptedIrn, buyerById, partyOf, priceInvoice, shipToText, type Buyer, type Invoice, type Settings } from './model'

const W = 595.28
const H = 841.89
const L = 20
const R = W - 20
const INK = rgb(0, 0, 0)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const BOX_TOP = 736
const BOX_H = 168
const BOX_BOTTOM = BOX_TOP - BOX_H
const MID = L + 258
const GOODS_BOTTOM = 214
const HEADER_H = 16
const WORDS_H = 26
const MONEY_H = 13
const MONEY_N = 4
const TAX_H = 64
const FOOT_TOP = 126
const FOOT_H = 88
const FOOT_BOTTOM = FOOT_TOP - FOOT_H
const QR_X = R - 68
const QR_Y = 748
const QR_S = 60

type PortalView = { irn: string; ack: string; ackDate: string; ewb: string; generated: string; validUpto: string }

export async function downloadGovtPdf(invoice: Invoice, settings: Settings, customers: Buyer[]) {
  const fontBytes = await fetch('/fonts/NotoSansDevanagari-Regular.ttf').then((response) => {
    if (!response.ok) throw new Error('Invoice font is missing.')
    return response.arrayBuffer()
  })
  const bytes = await buildGovtPdf(invoice, settings, customers, fontBytes)
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `invoice-${invoice.number || 'draft'}.pdf`
  link.click()
  URL.revokeObjectURL(url)
}

export async function buildGovtPdf(invoice: Invoice, settings: Settings, customers: Buyer[], fontBytes: ArrayBuffer) {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const font = await doc.embedFont(fontBytes, { subset: true })
  const seller = { ...partyOf(settings), ...(invoice.seller ?? {}) }
  const buyer = buyerById(customers, invoice.buyerId)
  const priced = priceInvoice(invoice, seller.stateCode)
  const totalPaise = priced.totalPaise
  const roundOffPaise = priced.roundOffPaise
  const portal = portalView(invoice)
  const qrValue = portal.irn
    ? `${portal.irn}|${portal.ack}|${portal.ewb}|${invoice.number}|${invoice.date}`
    : `INV|${seller.gstin}|${invoice.number}|${invoice.date}|${buyer?.gstin || ''}|${totalPaise}`
  const qr = await doc.embedPng(await qrPng(qrValue))
  const data: DrawData = { invoice, seller, buyer, priced, totalPaise, roundOffPaise, portal, qr }
  drawTaxInvoice(doc.addPage([W, H]), font, data)
  drawEway(doc.addPage([W, H]), font, data)
  return doc.save()
}

function drawTaxInvoice(page: PDFPage, font: PDFFont, data: DrawData) {
  const { invoice, seller, buyer, priced, totalPaise, roundOffPaise, portal, qr } = data
  const title = 'Tax Invoice'
  text(page, font, title, (W - font.widthOfTextAtSize(title, 12)) / 2, 822, 12, true)
  text(page, font, 'e-Invoice', QR_X, 822, 8, true)
  page.drawImage(qr, { x: QR_X, y: QR_Y, width: QR_S, height: QR_S })

  const irnLines = portal.irn ? [portal.irn.slice(0, 46), portal.irn.slice(46)] : ['', '']
  const head: [string, string][] = [
    ['IRN', irnLines[0]],
    ['', irnLines[1]],
    ['Ack No.', portal.ack],
    ['Ack Date', portal.ackDate],
  ]
  head.forEach((pair, index) => {
    const y = 806 - index * 12
    if (pair[0]) text(page, font, pair[0], L, y, 8, true)
    text(page, font, clip(font, pair[1], 8, QR_X - L - 70), L + 58, y, 8)
  })

  page.drawRectangle({ x: L, y: FOOT_BOTTOM, width: R - L, height: BOX_TOP - FOOT_BOTTOM, borderWidth: 0.9, borderColor: INK })
  rule(page, L, BOX_BOTTOM, R)
  rule(page, MID, BOX_TOP, MID, BOX_BOTTOM)

  const supply = supplyName(invoice, buyer)
  const leftLines = [
    seller.tradeName,
    seller.address,
    `${seller.city}, ${seller.stateName} ${seller.pincode}`,
    `GSTIN: ${seller.gstin}`,
    `PAN: ${seller.pan || ''}`,
    `CONT- ${seller.phone || ''}`,
    `GSTIN/UIN: ${seller.gstin}`,
    `State Name : ${seller.stateName}, Code : ${seller.stateCode}`,
    '',
    'Buyer (Bill to)',
    buyer?.name || '',
    buyer ? `${buyer.address}, ${buyer.city}, ${buyer.stateName}, ${buyer.pincode}` : '',
    `GSTIN/UIN  :  ${buyer?.gstin || ''}`,
    `State Name  :  ${buyer ? `${buyer.stateName}, Code : ${buyer.stateCode}` : ''}`,
    `Place of Supply  :  ${supply}`,
  ]
  if (invoice.shipToDifferent) leftLines.push('', 'Ship To', shipToText(invoice, buyer ?? null))
  drawClipped(page, font, leftLines, L + 4, BOX_TOP - 12, MID - L - 10, 7.5, BOX_BOTTOM + 6, new Set([seller.tradeName, 'Buyer (Bill to)', 'Ship To']))

  const rightW = R - MID
  const rowH = BOX_H / 6
  const third = rightW / 3
  const reference = [invoice.tokenNo, invoice.referenceDate].filter(Boolean).join('  ')
  const topRow: [string, string][] = [
    ['Invoice No.', invoice.number || ''],
    ['e-Way Bill No.', portal.ewb],
    ['Dated', invoice.date ? govtDate(invoice.date) : ''],
  ]
  rule(page, MID, BOX_TOP - rowH, R)
  topRow.forEach((pair, index) => {
    const x = MID + third * index
    const width = index === 2 ? rightW - third * 2 : third
    if (index > 0) rule(page, x, BOX_TOP, x, BOX_TOP - rowH)
    text(page, font, pair[0], x + 3, BOX_TOP - 10, 6, true)
    text(page, font, clip(font, pair[1], 8, width - 6), x + 3, BOX_TOP - rowH + 6, 8)
  })
  const pairs: [string, string][] = [
    ['Mode/Terms of Payment', invoice.paymentTerms || ''],
    ['Reference No. & Date.', reference],
    ['Other References', invoice.otherReferences || ''],
    ['Vessel/Flight No.', invoice.vehicleNo || ''],
    ['Place of receipt by shipper:', invoice.receiptPlace || ''],
    ['City/Port of Loading', invoice.loadingPlace || seller.city],
    ['City/Port of Discharge', invoice.dischargePlace || buyer?.city || ''],
    ['Bill of Lading/LR-RR No.', invoice.lrNo || ''],
    ['Terms of Delivery', invoice.deliveryTerms || ''],
    ['', ''],
  ]
  const cellW = rightW / 2
  for (let i = 0; i < 5; i += 1) {
    const bottom = BOX_TOP - rowH * (i + 2)
    const top = bottom + rowH
    rule(page, MID, bottom, R)
    rule(page, MID + cellW, bottom, MID + cellW, top)
    const left = pairs[i * 2]
    const right = pairs[i * 2 + 1]
    text(page, font, left[0], MID + 3, top - 9, 6, true)
    text(page, font, clip(font, left[1], 8, cellW - 6), MID + 3, bottom + 5, 8)
    if (right[0]) text(page, font, right[0], MID + cellW + 3, top - 9, 6, true)
    text(page, font, clip(font, right[1], 8, cellW - 6), MID + cellW + 3, bottom + 5, 8)
  }

  const cols = columnWidths()
  const starts = columnStarts(cols)
  rule(page, L, BOX_BOTTOM - HEADER_H, R)
  const heads = ['Sl No.', 'Description of Goods', 'HSN/SAC', 'Quantity', 'Rate', 'per', 'Amount']
  heads.forEach((label, index) => text(page, font, label, starts[index] + 2, BOX_BOTTOM - 11, 7, true))
  const moneyTop = GOODS_BOTTOM + WORDS_H + MONEY_H * MONEY_N
  for (let index = 1; index < starts.length - 1; index += 1) {
    rule(page, starts[index], BOX_BOTTOM, starts[index], GOODS_BOTTOM + WORDS_H)
  }

  let itemY = BOX_BOTTOM - HEADER_H - 11
  const itemFloor = moneyTop + 3
  const drawItem = (values: string[]) => {
    if (itemY < itemFloor) return
    values.forEach((value, index) => {
      const shown = clip(font, value, 8, cols[index] - 4)
      const width = font.widthOfTextAtSize(shown, 8)
      const alignRight = index === 3 || index === 4 || index === 6
      const x = alignRight ? starts[index] + cols[index] - width - 2 : starts[index] + 2
      text(page, font, shown, x, itemY, 8)
    })
    itemY -= 13
  }
  priced.lines.forEach((line, index) => {
    drawItem([
      String(index + 1),
      line.description,
      line.hsn,
      `${line.quantity} ${line.quantityUnit === 'QTL' ? 'Quntl' : 'Kg'}`,
      formatAmount(toPaise(line.rate)),
      line.rateUnit === 'QTL' ? 'Quntl' : 'Kg',
      formatAmount(line.taxablePaise),
    ])
  })
  const bags = Number(invoice.bardanaBags || '0')
  if (bags > 0) {
    drawItem([String(priced.lines.length + 1), invoice.bardanaName || 'Bora Bardaan', '', `${bags.toFixed(2)} Nag`, '', 'Nag', ''])
  }
  if (priced.additionalPaise > 0) {
    drawItem(['', 'Additional charges', '', '', '', '', formatAmount(priced.additionalPaise)])
  }

  const roundLabel = roundOffPaise < 0 ? 'Less : Round Off' : 'Round Off'
  const roundAmount = roundOffPaise < 0 ? `(-)${formatAmount(Math.abs(roundOffPaise))}` : formatAmount(roundOffPaise)
  const money: [string, string, boolean][] = priced.intra
    ? [
        ['CGST TAX', formatAmount(priced.cgstPaise), false],
        ['SGST TAX', formatAmount(priced.sgstPaise), false],
        [roundLabel, roundAmount, false],
        ['Total', `Rs. ${formatAmount(totalPaise)}`, true],
      ]
    : [
        ['IGST TAX', formatAmount(priced.igstPaise), false],
        ['', '', false],
        [roundLabel, roundAmount, false],
        ['Total', `Rs. ${formatAmount(totalPaise)}`, true],
      ]
  money.forEach((row, index) => {
    const top = moneyTop - MONEY_H * index
    rule(page, L, top, R)
    if (!row[0]) return
    const size = row[2] ? 8 : 7
    const labelWidth = font.widthOfTextAtSize(row[0], size)
    text(page, font, row[0], starts[6] - labelWidth - 4, top - 10, size, row[2])
    const amountWidth = font.widthOfTextAtSize(row[1], size)
    text(page, font, row[1], R - amountWidth - 3, top - 10, size, row[2])
  })
  rule(page, L, GOODS_BOTTOM + WORDS_H, R)
  rule(page, L, GOODS_BOTTOM, R)
  text(page, font, 'Amount Chargeable (in words)', L + 4, GOODS_BOTTOM + WORDS_H - 11, 7, true)
  text(page, font, 'E. & O.E', R - 46, GOODS_BOTTOM + WORDS_H - 11, 7)
  text(page, font, clip(font, inWords(Math.round(totalPaise / 100)), 8, R - L - 12), L + 4, GOODS_BOTTOM + 6, 8, true)

  drawTaxBlock(page, font, data)
  text(page, font, 'Remarks:', L + 4, GOODS_BOTTOM - TAX_H - 12, 7, true)
  text(
    page,
    font,
    clip(font, `Brokers- ${invoice.brokerName || ''}    Transpoter- ${invoice.transporterName || ''}    Cont No.- ${invoice.transporterPhone || ''}`, 7, R - L - 64),
    L + 52,
    GOODS_BOTTOM - TAX_H - 12,
    7,
  )

  rule(page, L, FOOT_TOP, R)
  rule(page, MID, FOOT_TOP, MID, FOOT_BOTTOM)
  drawClipped(page, font, [
    'Declaration',
    'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
  ], L + 4, FOOT_TOP - 12, MID - L - 10, 7, FOOT_BOTTOM + 16, new Set(['Declaration']))
  text(page, font, "Customer's Seal and Signature", L + 4, FOOT_BOTTOM + 6, 7)
  drawClipped(page, font, [
    "Company's Bank Details",
    `Bank Name : ${seller.bankName || ''}`,
    `A/c No. : ${seller.accountNo || ''}`,
    `Branch & IFS Code: ${seller.branch || ''} & ${seller.ifsc || ''}`,
  ], MID + 4, FOOT_TOP - 12, R - MID - 10, 7, FOOT_BOTTOM + 28, new Set(["Company's Bank Details"]))
  const signFor = `for ${seller.tradeName}`
  text(page, font, clip(font, signFor, 7, R - MID - 10), R - font.widthOfTextAtSize(clip(font, signFor, 7, R - MID - 10), 7) - 6, FOOT_BOTTOM + 22, 7, true)
  text(page, font, 'Authorised Signatory', R - 108, FOOT_BOTTOM + 6, 7)
  const caption = 'This is a Computer Generated Invoice'
  text(page, font, caption, (W - font.widthOfTextAtSize(caption, 8)) / 2, FOOT_BOTTOM - 14, 8)
}

function drawEway(page: PDFPage, font: PDFFont, data: DrawData) {
  const { invoice, seller, buyer, priced, totalPaise, roundOffPaise, portal, qr } = data
  const title = 'e-Way Bill'
  text(page, font, title, (W - font.widthOfTextAtSize(title, 12)) / 2, 822, 12, true)
  text(page, font, 'e-Way Bill', QR_X, 822, 8, true)
  page.drawImage(qr, { x: QR_X, y: QR_Y, width: QR_S, height: QR_S })
  const irnLines = portal.irn ? [portal.irn.slice(0, 46), portal.irn.slice(46)] : ['', '']
  const head: [string, string][] = [
    ['Doc No.', `Tax Invoice - ${invoice.number || ''}`],
    ['Date', invoice.date ? govtDate(invoice.date) : ''],
    ['IRN', irnLines[0]],
    ['', irnLines[1]],
    ['Ack No.', portal.ack],
    ['Ack Date', portal.ackDate],
  ]
  head.forEach((pair, index) => {
    const y = 806 - index * 12
    if (pair[0]) text(page, font, pair[0], L, y, 8, true)
    text(page, font, clip(font, pair[1], 8, QR_X - L - 70), L + 58, y, 8)
  })

  text(page, font, '1. e-Way Bill Details', L, 700, 9, true)
  const details: [string, string][] = [
    ['e-Way Bill No.', portal.ewb],
    ['Mode', modeLabel(invoice.transportMode)],
    ['Generated Date', portal.generated],
    ['Generated By', seller.gstin],
    ['Approx Distance', `${invoice.distanceKm || '0'} KM`],
    ['Valid Upto', portal.validUpto],
    ['Supply Type', 'Outward-Supply'],
    ['Transaction Type', 'Regular'],
  ]
  details.forEach((pair, index) => {
    const col = index % 2
    const row = Math.floor(index / 2)
    text(page, font, `${pair[0]} :  ${pair[1]}`, L + col * 270, 680 - row * 16, 8)
  })

  text(page, font, '2. Address Details', L, 600, 9, true)
  const addresses: [string, string][] = [
    ['From', `${seller.tradeName}, GSTIN : ${seller.gstin}, ${seller.stateName}`],
    ['Dispatch From', `${seller.address}, ${seller.city} ${seller.pincode}`],
    ['To', `${buyer?.name || ''}, GSTIN : ${buyer?.gstin || ''}`],
    ['Ship To', shipToText(invoice, buyer ?? null)],
  ]
  addresses.forEach((pair, index) => {
    const x = L + (index % 2) * 270
    const y = 580 - Math.floor(index / 2) * 32
    text(page, font, pair[0], x, y, 8, true)
    text(page, font, clip(font, pair[1], 8, 250), x, y - 12, 8)
  })

  text(page, font, '3. Goods Details', L, 500, 9, true)
  const goodsCols = [70, 190, 80, 110, R - L - 450]
  const goodsHeads = ['HSN Code', 'Product Name & Desc', 'Quantity', 'Taxable Amt', 'Tax Rate (C+S)']
  let gx = L
  goodsHeads.forEach((head, index) => {
    text(page, font, head, gx + 2, 484, 7, true)
    gx += goodsCols[index]
  })
  rule(page, L, 478, R)
  let gy = 464
  priced.lines.forEach((line) => {
    if (gy < 404) return
    const rate = priced.intra ? `${(line.gstRate / 2).toFixed(2)}+${(line.gstRate / 2).toFixed(2)}` : line.gstRate.toFixed(2)
    const values = [line.hsn, line.description, `${line.quantity} ${line.quantityUnit === 'QTL' ? 'QTL' : 'KG'}`, formatAmount(line.taxablePaise), rate]
    let cx = L
    values.forEach((value, index) => {
      text(page, font, clip(font, value, 8, goodsCols[index] - 4), cx + 2, gy, 8)
      cx += goodsCols[index]
    })
    gy -= 14
  })
  const bags = Number(invoice.bardanaBags || '0')
  if (bags > 0 && gy >= 404) {
    text(page, font, invoice.bardanaName || 'Bora Bardaan', L + 72, gy, 8)
    text(page, font, `${bags.toFixed(2)} QTL`, L + 262, gy, 8)
  }

  text(page, font, `Tot.Taxable Amt :  ${formatAmount(priced.taxablePaise)}`, L, 390, 8)
  text(page, font, `Other Amt :  ${roundOffPaise < 0 ? `(-)${formatAmount(Math.abs(roundOffPaise))}` : formatAmount(roundOffPaise)}`, L + 210, 390, 8)
  text(page, font, `Total Inv Amt :  Rs. ${formatAmount(totalPaise)}`, L + 380, 390, 8)
  text(page, font, `CGST Amt :  ${formatAmount(priced.cgstPaise)}`, L, 374, 8)
  text(page, font, `SGST Amt :  ${formatAmount(priced.sgstPaise)}`, L + 180, 374, 8)
  if (priced.igstPaise) text(page, font, `IGST Amt :  ${formatAmount(priced.igstPaise)}`, L + 340, 374, 8)

  text(page, font, '4. Transportation Details', L, 346, 9, true)
  text(page, font, `Transporter ID :  ${invoice.transporterId || ''}`, L, 328, 8)
  text(page, font, `Doc No. :  ${invoice.lrNo || ''}`, L + 270, 328, 8)
  text(page, font, `Name :  ${invoice.transporterName || ''}`, L, 312, 8)
  text(page, font, `Date :  ${invoice.date ? govtDate(invoice.date) : ''}`, L + 270, 312, 8)

  text(page, font, '5. Vehicle Details', L, 284, 9, true)
  text(page, font, `Vehicle No. :  ${invoice.vehicleNo || ''}`, L, 266, 8)
  text(page, font, `From :  ${seller.city || ''}`, L + 200, 266, 8)
  text(page, font, 'CEWB No. :', L + 360, 266, 8)
}

function drawTaxBlock(page: PDFPage, font: PDFFont, data: DrawData) {
  const { priced } = data
  const groups = new Map<string, { hsn: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number }>()
  for (const line of priced.lines) {
    const key = `${line.hsn}-${line.gstRate}`
    const current = groups.get(key) ?? { hsn: line.hsn, rate: line.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0 }
    const tax = gstPaise(line.taxablePaise, line.gstRate, priced.intra)
    current.taxable += line.taxablePaise
    current.cgst += tax.cgst
    current.sgst += tax.sgst
    current.igst += tax.igst
    groups.set(key, current)
  }
  const heads = priced.intra
    ? ['HSN/SAC', 'Taxable Value', 'Central Tax Rate', 'Central Tax Amount', 'State Tax Rate', 'State Tax Amount', 'Total Tax Amount']
    : ['HSN/SAC', 'Taxable Value', 'Integrated Tax Rate', 'Integrated Tax Amount', 'Total Tax Amount']
  const width = (R - L) / heads.length
  const top = GOODS_BOTTOM
  const rows = [...groups.values()].slice(0, 2)
  const gridBottom = top - 14 * (1 + Math.max(rows.length, 1))
  rule(page, L, top - 14, R)
  heads.forEach((head, index) => {
    text(page, font, clip(font, head, 6, width - 4), L + index * width + 2, top - 10, 6, true)
    if (index > 0) rule(page, L + index * width, top, L + index * width, gridBottom)
  })
  rows.forEach((group, rowIndex) => {
    const y = top - 14 - 14 * rowIndex
    rule(page, L, y - 14, R)
    const total = group.cgst + group.sgst + group.igst
    const values = priced.intra
      ? [group.hsn, formatAmount(group.taxable), `${(group.rate / 2).toFixed(2)}%`, formatAmount(group.cgst), `${(group.rate / 2).toFixed(2)}%`, formatAmount(group.sgst), formatAmount(total)]
      : [group.hsn, formatAmount(group.taxable), `${group.rate.toFixed(2)}%`, formatAmount(group.igst), formatAmount(total)]
    values.forEach((value, index) => text(page, font, clip(font, value, 7, width - 4), L + index * width + 2, y - 10, 7))
  })
  if (!rows.length) rule(page, L, top - 28, R)
  const taxPaise = priced.cgstPaise + priced.sgstPaise + priced.igstPaise
  text(page, font, clip(font, `Tax Amount (in words) :  ${amountInWords(taxPaise)}`, 7, R - L - 8), L + 4, top - TAX_H + 4, 7)
}

function columnWidths() {
  const widths = [28, 198, 62, 78, 58, 36]
  const used = widths.reduce((sum, width) => sum + width, 0)
  return [...widths, R - L - used]
}

function columnStarts(cols: number[]) {
  const starts = [L]
  cols.forEach((width) => starts.push(starts[starts.length - 1] + width))
  return starts
}

function drawClipped(page: PDFPage, font: PDFFont, lines: string[], x: number, y: number, width: number, size: number, floor: number, bold: Set<string>) {
  for (const line of lines) {
    const parts = line ? wrap(font, line, size, width) : ['']
    for (const part of parts) {
      if (y < floor) return
      if (part) text(page, font, part, x, y, size, bold.has(line))
      y -= size + 2.5
    }
  }
}

function wrap(font: PDFFont, value: string, size: number, width: number) {
  const words = value.split(/\s+/).flatMap((word) => splitWide(font, word, size, width))
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (font.widthOfTextAtSize(next, size) <= width) line = next
    else {
      if (line) lines.push(line)
      line = word
    }
  }
  if (line) lines.push(line)
  return lines.length ? lines : ['']
}

function splitWide(font: PDFFont, word: string, size: number, width: number) {
  if (!word || font.widthOfTextAtSize(word, size) <= width) return [word]
  const parts: string[] = []
  let chunk = ''
  for (const char of word) {
    const next = chunk + char
    if (font.widthOfTextAtSize(next, size) <= width) chunk = next
    else {
      if (chunk) parts.push(chunk)
      chunk = char
    }
  }
  if (chunk) parts.push(chunk)
  return parts
}

function clip(font: PDFFont, value: string, size: number, width: number) {
  if (!value || font.widthOfTextAtSize(value, size) <= width) return value
  let shown = value
  while (shown && font.widthOfTextAtSize(`${shown}...`, size) > width) shown = shown.slice(0, -1)
  return shown ? `${shown}...` : ''
}

function text(page: PDFPage, font: PDFFont, value: string, x: number, y: number, size: number, bold = false) {
  if (!value) return
  page.drawText(value, { x, y, size, font, color: INK })
  if (bold) page.drawText(value, { x: x + 0.35, y, size, font, color: INK })
}

function rule(page: PDFPage, x1: number, y1: number, x2: number, y2 = y1) {
  page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.6, color: INK })
}

function portalView(invoice: Invoice): PortalView {
  const irn = acceptedIrn(invoice.einvoice?.irn)
  return {
    irn,
    ack: irn ? invoice.einvoice.ackNo : '',
    ackDate: irn ? invoice.einvoice.ackDate : '',
    ewb: invoice.eway?.ewayNo || '',
    generated: invoice.eway?.generatedAt || '',
    validUpto: invoice.eway?.validUpto || '',
  }
}

function supplyName(invoice: Invoice, buyer: ReturnType<typeof buyerById>) {
  if (buyer && invoice.placeOfSupply === buyer.stateCode) return buyer.stateName
  if (invoice.shipToDifferent && invoice.placeOfSupply === invoice.shipStateCode) return invoice.shipStateName
  return invoice.placeOfSupply
}

function govtDate(iso: string) {
  const [year, month, day] = iso.split('-')
  const monthName = MONTHS[Number(month) - 1]
  if (!day || !monthName || !year) return iso
  return `${day}-${monthName}-${year.slice(2)}`
}

function modeLabel(mode: string) {
  if (mode === 'RAIL') return '2 - Rail'
  if (mode === 'AIR') return '3 - Air'
  if (mode === 'SHIP') return '4 - Ship'
  return '1 - Road'
}

async function qrPng(value: string) {
  const url = await QRCode.toDataURL(value, { margin: 0, width: 256, errorCorrectionLevel: 'M' })
  const binary = atob(url.split(',')[1])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

type DrawData = {
  invoice: Invoice
  seller: ReturnType<typeof partyOf>
  buyer: ReturnType<typeof buyerById>
  priced: ReturnType<typeof priceInvoice>
  totalPaise: number
  roundOffPaise: number
  portal: PortalView
  qr: Awaited<ReturnType<PDFDocument['embedPng']>>
}
