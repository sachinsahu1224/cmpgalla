import { callGstin, gstinApiKey, gstinTestMode, stripEmpty, type GstinResult } from './gstinapi';

type FetchLike = typeof fetch;
type Fields = Record<string, unknown>;

const EWB_FIELDS = {
  lookup: ['doc_type', 'doc_no'],
  details: ['ewaybill_no'],
  pdf: ['ewaybill_no', 'print_type', 'format'],
  fromIrn: ['irn', 'distance', 'trans_mode', 'vehicle_no', 'vehicle_type', 'trans_id', 'trans_name', 'trans_doc_no', 'trans_doc_date', 'disp_dtls', 'exp_ship_dtls'],
  consolidated: ['ewaybill_nos', 'from_place', 'from_state', 'trans_mode', 'vehicle_no', 'trans_doc_no', 'trans_doc_date'],
  consolidatedDetails: ['consolidated_ewaybill_no'],
  regenerate: ['consolidated_ewaybill_no', 'from_place', 'from_state', 'trans_mode', 'reason_code', 'reason_remark', 'vehicle_no', 'trans_doc_no', 'trans_doc_date'],
  transporterList: ['date', 'gen_gstin', 'state_code'],
  otherPartyList: ['date'],
  updateVehicle: ['ewaybill_no', 'vehicle_no', 'from_place', 'from_state', 'reason_code', 'reason_remark', 'trans_mode', 'trans_doc_no', 'trans_doc_date'],
  updateTransporter: ['ewaybill_no', 'transporter_id'],
  extendValidity: ['ewaybill_no', 'from_place', 'from_state', 'from_pincode', 'remaining_distance', 'extension_reason_code', 'extension_remark', 'consignment_status', 'vehicle_no', 'transit_type', 'trans_mode', 'trans_doc_no', 'trans_doc_date', 'address_line1', 'address_line2', 'address_line3'],
  reject: ['ewaybill_no'],
  cancel: ['ewaybill_no'],
  close: ['ewaybill_no'],
} as const;

export function ewayEnvError() {
  const missing = ['GSTIN_API_KEY', 'GSTIN', 'EWB_USERNAME', 'EWB_PASSWORD'].filter((name) => !(process.env[name] || '').trim());
  return missing.length ? `Set ${missing.join(', ')} on the server. No request was sent.` : null;
}

export function generateEwaybill(payload: unknown, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill', { payload: stripEmpty(payload) }, fetchImpl);
}

export function lookupEwaybill(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/lookup', pick(fields, EWB_FIELDS.lookup), fetchImpl);
}

export function ewaybillDetails(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/details', pick(fields, EWB_FIELDS.details), fetchImpl);
}

export function ewaybillPdf(fields: Fields, fetchImpl?: FetchLike) {
  const chosen = pick(fields, EWB_FIELDS.pdf);
  if (!chosen.format) chosen.format = 'base64';
  return send('/v1/ewaybill/pdf', chosen, fetchImpl);
}

export function ewaybillFromIrn(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/from-irn', pick(fields, EWB_FIELDS.fromIrn), fetchImpl, 'einv');
}

export function consolidateEwaybills(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/consolidated', pick(fields, EWB_FIELDS.consolidated), fetchImpl);
}

export function consolidatedDetails(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/consolidated/details', pick(fields, EWB_FIELDS.consolidatedDetails), fetchImpl);
}

export function regenerateConsolidated(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/consolidated/regenerate', pick(fields, EWB_FIELDS.regenerate), fetchImpl);
}

export function transporterEwaybills(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/transporter/list', pick(fields, EWB_FIELDS.transporterList), fetchImpl);
}

export function otherPartyEwaybills(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/other-party/list', pick(fields, EWB_FIELDS.otherPartyList), fetchImpl);
}

export function updateEwayVehicle(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/update-vehicle', pick(fields, EWB_FIELDS.updateVehicle), fetchImpl);
}

export function updateEwayTransporter(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/update-transporter', pick(fields, EWB_FIELDS.updateTransporter), fetchImpl);
}

export function extendEwayValidity(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/extend-validity', pick(fields, EWB_FIELDS.extendValidity), fetchImpl);
}

export function rejectEwaybill(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/reject', pick(fields, EWB_FIELDS.reject), fetchImpl);
}

export function cancelEwaybill(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/cancel', pick(fields, EWB_FIELDS.cancel), fetchImpl);
}

export function closeEwaybill(fields: Fields, fetchImpl?: FetchLike) {
  return send('/v1/ewaybill/close', pick(fields, EWB_FIELDS.close), fetchImpl);
}

function send(path: string, fields: Fields, fetchImpl?: FetchLike, login: 'ewb' | 'einv' = 'ewb'): Promise<GstinResult> {
  const missing = login === 'einv'
    ? ['GSTIN_API_KEY', 'GSTIN', 'EINV_USERNAME', 'EINV_PASSWORD'].filter((name) => !(process.env[name] || '').trim())
    : ['GSTIN_API_KEY', 'GSTIN', 'EWB_USERNAME', 'EWB_PASSWORD'].filter((name) => !(process.env[name] || '').trim());
  if (missing.length) return Promise.resolve(notSent(`Set ${missing.join(', ')} on the server. No request was sent.`));
  const body: Record<string, unknown> = login === 'einv'
    ? {
      gstin: process.env.GSTIN!.trim(),
      einv_username: process.env.EINV_USERNAME!.trim(),
      password: process.env.EINV_PASSWORD || '',
      ...fields,
    }
    : {
      gstin: process.env.GSTIN!.trim(),
      gstin_username: process.env.EWB_USERNAME!.trim(),
      password: process.env.EWB_PASSWORD || '',
      ...fields,
    };
  if (gstinTestMode()) body.test_mode = true;
  return callGstin(path, {
    apiKey: gstinApiKey(),
    gstin: String(body.gstin),
    username: String(login === 'einv' ? body.einv_username : body.gstin_username),
    password: String(body.password),
    payload: fields.payload ?? null,
    testMode: gstinTestMode(),
    fetchImpl,
    ...(fetchImpl ? { retryDelayMs: 0 } : {}),
  }, body);
}

function pick(source: Fields, keys: readonly string[]) {
  const out: Fields = {};
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return stripEmpty(out) as Fields;
}

function notSent(message: string): GstinResult {
  return {
    status: 'NOT_SENT',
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
    retryable: false,
    httpStatus: null,
    message,
    response: null,
  };
}
