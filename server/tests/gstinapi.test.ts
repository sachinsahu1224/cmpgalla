import { buildEwayPayload, buildNicInvoice } from '../src/gst/payload';
import { postGstinEinvoice, postGstinEwaybill } from '../src/gst/gstinapi';
import { priceInvoice } from '../src/invoice-calc';

const seller = { gstin: '23AXQPJ6375E1Z9', legalName: 'Abhishek Traders', address: 'Rahatgarh', location: 'Rahatgarh', pincode: '470119', stateCode: '23' };
const buyer = { gstin: '23CDGPR7584H1Z3', legalName: 'KESHAR ENTERPRISE', address: 'Basoda', location: 'Vidisha', pincode: '464221', stateCode: '23' };
const irn = 'a'.repeat(64);

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('gstinapi e-invoice', () => {
  it('keeps the IRN when the e-way bill is refused and sends the next call to /v1/ewaybill', async () => {
    const priced = priceInvoice([
      { description: 'Soyabeen', hsnCode: '12019000', quantity: '313.95', quantityUnit: 'QTL', rate: '4507', rateUnit: 'QTL', gstRate: '5' },
    ], { shortageMode: 'NONE', bardanaMode: 'NONE', bardanaRate: '0' }, true);
    const invoice = {
      number: '48',
      invoiceDate: '2025-11-23',
      placeOfSupply: '23',
      vehicleNo: 'RJ09GC7788',
      distanceKm: 0,
      transporterName: '',
      transporterGstId: '',
      lrNumber: '',
      transportMode: 'ROAD',
    };
    const payload = buildNicInvoice(seller, buyer, priced, invoice);
    const details = payload['EwbDtls'] as Record<string, unknown>;
    expect(details.Distance).toBe(0);
    expect(details.VehNo).toBe('RJ09GC7788');
    expect(details).not.toHaveProperty('TransId');
    expect(details).not.toHaveProperty('TransName');
    expect(details).not.toHaveProperty('TransDocNo');
    expect(details).not.toHaveProperty('TransDocDt');
    expect(JSON.stringify(details)).not.toContain('""');

    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ url: String(url), body });
      if (String(url).endsWith('/v1/einvoice')) {
        return json(200, {
          success: true,
          irn,
          ack_no: '112010012345678',
          ack_date: '2026-09-08 10:00:00',
          doc_no: '48',
          qr_code_image: 'signed-qr',
          signed_invoice: 'signed-invoice',
          ewaybill_status: 'failed',
          ewaybill_no: null,
          ewaybill_error: { code: null, message: 'Invalid vehicle number', details: ['VehNo is not valid'] },
          fix: 'Correct the vehicle number and call POST /v1/ewaybill.',
          already_existed: false,
        });
      }
      return json(200, {
        success: true,
        ewaybill_no: '351000000999',
        ewaybill_date: '2026-09-08 10:00:00',
        valid_upto: '2026-09-09 23:59:00',
        doc_no: '48',
        already_existed: false,
      });
    };

    const filed = await postGstinEinvoice({
      apiKey: 'gak_test',
      gstin: seller.gstin,
      username: 'einv-user',
      password: 'einv-secret',
      payload,
      testMode: true,
      testScenario: 'ewaybill_failed',
      fetchImpl,
      retryDelayMs: 0,
    });
    expect(filed.irn).toBe(irn);
    expect(filed.ackNo).toBe('112010012345678');
    expect(filed.signedQr).toBe('signed-qr');
    expect(filed.ewayStatus).toBe('failed');
    expect(filed.ewayNo).toBeNull();
    expect(filed.message).toContain('Invalid vehicle number');
    expect(filed.message).toContain('Do not send this invoice');
    const einvoice = calls[0];
    expect(einvoice.url).toBe('https://www.gstinapi.in/v1/einvoice');
    expect(einvoice.body.test_mode).toBe(true);
    expect(einvoice.body.test_scenario).toBe('ewaybill_failed');
    expect(einvoice.body.einv_username).toBe('einv-user');

    const ewayPayload = buildEwayPayload(seller, buyer, priced, invoice);
    const recovered = await postGstinEwaybill({
      apiKey: 'gak_test',
      gstin: seller.gstin,
      username: 'ewb-user',
      password: 'ewb-secret',
      payload: ewayPayload,
      testMode: true,
      fetchImpl,
      retryDelayMs: 0,
    });
    expect(recovered.ewayNo).toBe('351000000999');
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toBe('https://www.gstinapi.in/v1/ewaybill');
    expect(calls.filter((call) => call.url.endsWith('/v1/einvoice'))).toHaveLength(1);
    const sent = calls[1].body.payload as { docNo: string; docDate: string };
    expect(sent.docNo).toBe('48');
    expect(sent.docDate).toBe('23/11/2025');
    expect(calls[1].body.gstin_username).toBe('ewb-user');
  });

  it('does not retry a rejection and does retry an unavailable filing service', async () => {
    let rejected = 0;
    const refused = await postGstinEinvoice({
      apiKey: 'gak_test',
      gstin: '23AXQPJ6375E1Z9',
      username: 'user',
      password: 'secret',
      payload: { DocDtls: { No: '48' } },
      testMode: true,
      fetchImpl: async () => {
        rejected += 1;
        return json(400, { success: false, error: 'Buyer GSTIN is invalid', error_code: '2150' });
      },
      retryDelayMs: 0,
    });
    expect(rejected).toBe(1);
    expect(refused.irn).toBeNull();
    expect(refused.retryable).toBe(false);
    expect(refused.message).toContain('Nothing was charged');

    let unavailable = 0;
    const retried = await postGstinEinvoice({
      apiKey: 'gak_test',
      gstin: '23AXQPJ6375E1Z9',
      username: 'user',
      password: 'secret',
      payload: { DocDtls: { No: '48' } },
      testMode: true,
      fetchImpl: async () => {
        unavailable += 1;
        if (unavailable === 1) return json(502, { success: false, error: 'upstream down' });
        return json(200, { success: true, irn, ack_no: '1', ack_date: '2026-09-08 10:00:00', qr_code_image: 'qr', signed_invoice: 'signed', ewaybill_status: 'not_requested', ewaybill_no: null, already_existed: false, credits_remaining: 197 });
      },
      retryDelayMs: 0,
    });
    expect(unavailable).toBe(2);
    expect(retried.irn).toBe(irn);
    expect(retried.ewayStatus).toBe('not_requested');
  });
});
