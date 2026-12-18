const BASE = 'https://www.gstinapi.in';
const IRN_RE = /^[0-9a-fA-F]{64}$/;
const TEST_IRN_RE = /^TEST-\S+$/;

type FetchLike = typeof fetch;

export type GstinResult = {
  status: 'GENERATED' | 'FAILED' | 'NOT_SENT';
  irn: string | null;
  ackNo: string | null;
  ackDate: string | null;
  signedQr: string | null;
  signedInvoice: string | null;
  ewayNo: string | null;
  generatedAt: string | null;
  validUpto: string | null;
  ewayStatus: 'generated' | 'failed' | 'not_requested' | null;
  alreadyExisted: boolean;
  retryable: boolean;
  httpStatus: number | null;
  message: string;
  response: unknown;
};

export type GstinCall = {
  apiKey: string;
  gstin: string;
  username: string;
  password: string;
  payload: unknown;
  testMode: boolean;
  testScenario?: 'ewaybill_failed';
  fetchImpl?: FetchLike;
  retryDelayMs?: number;
};

export function gstinApiKey() {
  return (process.env.GSTIN_API_KEY || '').trim();
}

export function gstinTestMode() {
  return process.env.GSTIN_TEST_MODE !== 'false';
}

export function stripEmpty(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripEmpty);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (item === '' || item === null || item === undefined) continue;
    const next = stripEmpty(item);
    if (next === '' || next === null || next === undefined) continue;
    if (typeof next === 'object' && !Array.isArray(next) && Object.keys(next as object).length === 0) continue;
    out[key] = next;
  }
  return out;
}

export function postGstinEinvoice(input: GstinCall) {
  const payload = stripEmpty(input.payload);
  const body: Record<string, unknown> = {
    gstin: input.gstin,
    einv_username: input.username,
    password: input.password,
    payload,
    txn_type: 'INV',
  };
  if (input.testMode) body.test_mode = true;
  if (input.testMode && input.testScenario) body.test_scenario = input.testScenario;
  return postGstin('/v1/einvoice', input, body, 'einvoice');
}

export function postGstinEwaybill(input: GstinCall) {
  const body: Record<string, unknown> = {
    gstin: input.gstin,
    gstin_username: input.username,
    password: input.password,
    payload: stripEmpty(input.payload),
  };
  if (input.testMode) body.test_mode = true;
  return postGstin('/v1/ewaybill', input, body, 'eway');
}

export function callGstin(path: string, input: GstinCall, body: Record<string, unknown>) {
  return postGstin(path, input, body, 'record');
}

export function einvLogin(company: { irpUsername: string | null; irpPassword: string | null }) {
  return {
    username: (process.env.EINV_USERNAME || company.irpUsername || '').trim(),
    password: process.env.EINV_PASSWORD || company.irpPassword || '',
  };
}

export function ewbLogin(company: { ewbUsername: string | null; ewbPassword: string | null; irpUsername: string | null; irpPassword: string | null }) {
  return {
    username: (process.env.EWB_USERNAME || company.ewbUsername || '').trim(),
    password: process.env.EWB_PASSWORD || company.ewbPassword || '',
  };
}

async function postGstin(path: string, input: GstinCall, body: Record<string, unknown>, kind: 'einvoice' | 'eway' | 'record'): Promise<GstinResult> {
  if (!input.apiKey) return failed('NOT_SENT', 'Set GSTIN_API_KEY on the server. No request was sent.', false);
  const fetchImpl = input.fetchImpl ?? fetch;
  let attempt = 0;
  let lastMessage = 'The filing service did not answer.';
  while (attempt < 3) {
    attempt += 1;
    let response: Response;
    try {
      response = await fetchImpl(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': input.apiKey },
        body: JSON.stringify(body),
      });
    } catch (error) {
      lastMessage = error instanceof Error ? error.message : lastMessage;
      if (attempt < 3) {
        await pause(input.retryDelayMs ?? delayFor(attempt));
        continue;
      }
      return failed('FAILED', `${lastMessage} The same document number can be sent again.`, true);
    }
    const json = await readJson(response);
    if (response.status === 429 || response.status === 502) {
      lastMessage = statusMessage(response.status, json);
      if (attempt < 3) {
        await pause(input.retryDelayMs ?? delayFor(attempt));
        continue;
      }
      return failed('FAILED', lastMessage, true, json, response.status);
    }
    noteCredits(path, json, input.testMode);
    if (!response.ok || json?.['success'] === false) {
      return failed('FAILED', statusMessage(response.status, json, input.testMode, path), false, json, response.status);
    }
    if (kind === 'einvoice') return readEinvoice(json);
    if (kind === 'eway') return readEway(json);
    return readRecord(json);
  }
  return failed('FAILED', lastMessage, true);
}

function readEinvoice(json: Record<string, unknown> | null): GstinResult {
  const irn = acceptedIrn(json?.['irn']);
  const ewayStatus = ewayStatusOf(json?.['ewaybill_status']);
  const ewayNo = text(json?.['ewaybill_no']);
  const alreadyExisted = json?.['already_existed'] === true;
  const ewayError = ewayErrorText(json?.['ewaybill_error'], json?.['fix']);
  let message = irn ? 'IRN received from gstinapi.' : 'The e-invoice response had no IRN.';
  if (alreadyExisted) message = 'This invoice already had an IRN. The existing IRN was returned, and the e-way bill was not tried again.';
  else if (ewayStatus === 'failed') message = `IRN issued. The e-way bill was refused: ${ewayError || 'the government system gave no reason'}. Fix that, then generate the e-way bill. Do not send this invoice for an IRN again.`;
  else if (ewayStatus === 'generated' && ewayNo) message = 'IRN and e-way bill received from gstinapi.';
  return {
    status: irn ? 'GENERATED' : 'FAILED',
    irn,
    ackNo: text(json?.['ack_no']),
    ackDate: text(json?.['ack_date']),
    signedQr: irn ? text(json?.['qr_code_image']) : null,
    signedInvoice: irn ? text(json?.['signed_invoice']) : null,
    ewayNo: ewayStatus === 'generated' ? ewayNo : null,
    generatedAt: text(json?.['ewaybill_date']),
    validUpto: text(json?.['ewaybill_valid_upto']),
    ewayStatus,
    alreadyExisted,
    retryable: false,
    httpStatus: 200,
    message,
    response: publicJson(json),
  };
}

function readEway(json: Record<string, unknown> | null): GstinResult {
  const ewayNo = text(json?.['ewaybill_no']);
  const alreadyExisted = json?.['already_existed'] === true;
  return {
    status: ewayNo ? 'GENERATED' : 'FAILED',
    irn: acceptedIrn(json?.['irn']),
    ackNo: null,
    ackDate: null,
    signedQr: null,
    signedInvoice: null,
    ewayNo,
    generatedAt: text(json?.['ewaybill_date']),
    validUpto: text(json?.['valid_upto'] ?? json?.['ewaybill_valid_upto']),
    ewayStatus: ewayNo ? 'generated' : 'failed',
    alreadyExisted,
    retryable: false,
    httpStatus: 200,
    message: ewayNo
      ? (alreadyExisted ? 'This document already had an e-way bill. The existing number was returned.' : 'e-Way bill received from gstinapi.')
      : 'The e-way bill response had no number.',
    response: publicJson(json),
  };
}

function readRecord(json: Record<string, unknown> | null): GstinResult {
  const ewayNo = text(json?.['ewaybill_no']) || text(json?.['consolidated_ewaybill_no']);
  const alreadyExisted = json?.['already_existed'] === true;
  return {
    status: 'GENERATED',
    irn: acceptedIrn(json?.['irn']),
    ackNo: text(json?.['ack_no']),
    ackDate: text(json?.['ack_date']),
    signedQr: text(json?.['qr_code_image']),
    signedInvoice: text(json?.['signed_invoice']),
    ewayNo,
    generatedAt: text(json?.['ewaybill_date']) || text(json?.['consolidated_ewaybill_date']),
    validUpto: text(json?.['valid_upto'] ?? json?.['ewaybill_valid_upto']),
    ewayStatus: ewayNo ? 'generated' : null,
    alreadyExisted,
    retryable: false,
    httpStatus: 200,
    message: alreadyExisted ? 'The existing document was returned. It was not filed again.' : 'gstinapi accepted the request.',
    response: publicJson(json),
  };
}

function acceptedIrn(value: unknown) {
  if (typeof value !== 'string') return null;
  const irn = value.trim();
  if (IRN_RE.test(irn) || TEST_IRN_RE.test(irn)) return irn;
  return null;
}

function ewayStatusOf(value: unknown): GstinResult['ewayStatus'] {
  if (value === 'generated' || value === 'failed' || value === 'not_requested') return value;
  return null;
}

function ewayErrorText(error: unknown, fix: unknown) {
  const parts: string[] = [];
  if (error && typeof error === 'object') {
    const row = error as { code?: unknown; message?: unknown; details?: unknown };
    if (row.code !== null && row.code !== undefined && String(row.code).trim()) parts.push(String(row.code));
    if (typeof row.message === 'string' && row.message.trim()) parts.push(row.message.trim());
    if (Array.isArray(row.details)) {
      for (const item of row.details) {
        if (typeof item === 'string' && item.trim()) parts.push(item.trim());
      }
    }
  }
  if (typeof fix === 'string' && fix.trim()) parts.push(fix.trim());
  return parts.join(' ');
}

function statusMessage(status: number, json: Record<string, unknown> | null, testMode = true, path = '') {
  const reason = text(json?.['error']) || 'The filing service rejected the request.';
  const code = text(json?.['error_code']);
  const coded = code ? `${reason} (${code})` : reason;
  let message = coded;
  if (status === 400) message = `${coded} Nothing was charged.`;
  else if (status === 401) message = 'The gstinapi key was refused. Nothing was sent to the government system.';
  else if (status === 402) message = 'Not enough gstinapi credits. Buy more credits before filing. Nothing was filed.';
  else if (status === 403) message = 'The gstinapi account is deactivated. Nothing was filed.';
  else if (status === 429) message = 'gstinapi rate limit. The same document can be sent again.';
  else if (status === 502) message = `${coded} The filing service was unavailable. The same document can be sent again.`;
  if (!testMode && status === 400 && path.includes('ewaybill')) {
    message += ' Live calls need e-way bill API access enabled once for this GSTIN. Contact gstinapi.in support if that access was never set up.';
  }
  return message;
}

function failed(status: GstinResult['status'], message: string, retryable: boolean, response: unknown = null, httpStatus: number | null = null): GstinResult {
  return {
    status,
    irn: null,
    ackNo: null,
    ackDate: null,
    signedQr: null,
    signedInvoice: null,
    ewayNo: null,
    generatedAt: null,
    validUpto: null,
    ewayStatus: null,
    alreadyExisted: false,
    retryable,
    httpStatus,
    message,
    response: publicJson(response),
  };
}

function publicJson(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value ?? null;
  const copy = { ...(value as Record<string, unknown>) };
  delete copy['password'];
  delete copy['gstin_username'];
  delete copy['einv_username'];
  return copy;
}

function noteCredits(path: string, json: Record<string, unknown> | null, testMode: boolean) {
  if (testMode) return;
  const credits = json?.['credits_remaining'];
  if (credits === undefined || credits === null) return;
  console.info(`gstinapi ${path} credits_remaining=${String(credits)}`);
}

async function readJson(response: Response) {
  const textBody = await response.text();
  if (!textBody) return null;
  try {
    const parsed = JSON.parse(textBody) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return { error: textBody.slice(0, 500) };
  }
}

function text(value: unknown) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number') return String(value);
  return null;
}

function delayFor(attempt: number) {
  return 200 * 2 ** (attempt - 1);
}

function pause(ms: number) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}
