import { ewaybillFromIrn, generateEwaybill, lookupEwaybill } from '../src/gst/ewaybill';

const saved = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, saved);
});

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function useEnv() {
  process.env.GSTIN_API_KEY = 'gak_test';
  process.env.GSTIN = '24AAAAA0000A1Z5';
  process.env.EWB_USERNAME = 'ewb_api_username';
  process.env.EWB_PASSWORD = 'ewb_api_password';
  process.env.EINV_USERNAME = 'einv_api_username';
  process.env.EINV_PASSWORD = 'einv_api_password';
  process.env.GSTIN_TEST_MODE = 'true';
}

describe('eway bill management', () => {
  it('files in test mode and retries a timeout with the same document number', async () => {
    useEnv();
    const calls: { url: string; key: string; body: { payload: { docNo: string }; test_mode?: boolean; password?: string } }[] = [];
    let attempt = 0;
    const fetchImpl: typeof fetch = async (url, init) => {
      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body));
      calls.push({ url: String(url), key: headers.get('x-api-key') || '', body });
      attempt += 1;
      if (attempt === 1) throw new Error('timed out');
      return json(200, {
        success: true,
        ewaybill_no: 'TEST-351000000123',
        ewaybill_date: '14/09/2026 11:28:00 AM',
        valid_upto: '16/09/2026 11:59:00 PM',
        doc_no: 'INV-1001',
        already_existed: true,
        credits_remaining: 197,
      });
    };
    const result = await generateEwaybill({ supplyType: 'O', docType: 'INV', docNo: 'INV-1001', transporterName: '' }, fetchImpl);
    expect(result.status).toBe('GENERATED');
    expect(result.alreadyExisted).toBe(true);
    expect(result.ewayNo).toBe('TEST-351000000123');
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe('https://www.gstinapi.in/v1/ewaybill');
    expect(calls[0].key).toBe('gak_test');
    expect(calls[0].body.test_mode).toBe(true);
    expect(calls[0].body.payload.docNo).toBe('INV-1001');
    expect(calls[1].body.payload.docNo).toBe('INV-1001');
    expect(JSON.stringify(calls[0].body.payload)).not.toContain('transporterName');
    expect(JSON.stringify(result.response)).not.toContain('ewb_api_password');
  });

  it('keeps a rejection, a credit shortage, and an outage apart', async () => {
    useEnv();
    let rejected = 0;
    const refusal = await lookupEwaybill({ doc_type: 'INV', doc_no: 'INV-1001' }, async () => {
      rejected += 1;
      return json(400, { success: false, error: 'Document number is missing', error_code: null });
    });
    expect(rejected).toBe(1);
    expect(refusal.retryable).toBe(false);
    expect(refusal.httpStatus).toBe(400);
    expect(refusal.message).toContain('Nothing was charged');

    const credits = await lookupEwaybill({ doc_type: 'INV', doc_no: 'INV-1001' }, async () => json(402, { success: false, error: 'insufficient credits' }));
    expect(credits.httpStatus).toBe(402);
    expect(credits.message).toContain('Buy more credits');
    expect(credits.retryable).toBe(false);

    let outages = 0;
    const down = await lookupEwaybill({ doc_type: 'INV', doc_no: 'INV-1001' }, async () => {
      outages += 1;
      return json(502, { success: false, error: 'upstream down' });
    });
    expect(outages).toBe(3);
    expect(down.retryable).toBe(true);
    expect(down.httpStatus).toBe(502);
  });

  it('uses the e-invoice user for an IRN and warns on a live rejection', async () => {
    useEnv();
    process.env.GSTIN_TEST_MODE = 'false';
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const filed = await ewaybillFromIrn({ irn: 'a'.repeat(64), distance: 0, vehicle_no: 'GJ05AB1234' }, async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return json(200, { success: true, irn: 'a'.repeat(64), ewaybill_no: '351000000999', already_existed: false, credits_remaining: 10 });
    });
    expect(calls[0].url).toBe('https://www.gstinapi.in/v1/ewaybill/from-irn');
    expect(calls[0].body.einv_username).toBe('einv_api_username');
    expect(calls[0].body.test_mode).toBeUndefined();
    expect(filed.ewayNo).toBe('351000000999');

    const live = await lookupEwaybill({ doc_type: 'INV', doc_no: 'INV-1001' }, async () => json(400, { success: false, error: 'Invalid login credentials', error_code: '108' }));
    expect(live.message).toContain('gstinapi.in support');
  });
});
