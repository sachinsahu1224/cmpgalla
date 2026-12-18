import { Router } from 'express';
import { requireAuth, requireWriter } from '../auth';
import {
  cancelEwaybill,
  closeEwaybill,
  consolidateEwaybills,
  consolidatedDetails,
  ewaybillDetails,
  ewaybillFromIrn,
  ewaybillPdf,
  extendEwayValidity,
  generateEwaybill,
  lookupEwaybill,
  otherPartyEwaybills,
  regenerateConsolidated,
  rejectEwaybill,
  transporterEwaybills,
  updateEwayTransporter,
  updateEwayVehicle,
} from '../gst/ewaybill';
import type { GstinResult } from '../gst/gstinapi';

export const ewaybillRouter = Router();
ewaybillRouter.use(requireAuth, requireWriter);

ewaybillRouter.post('/generate', bind((body) => generateEwaybill(body.payload)));

function bind(action: (fields: Record<string, unknown>) => Promise<GstinResult>) {
  return async (req: { body?: Record<string, unknown> }, res: { status: (code: number) => { json: (body: unknown) => void } }, next: (error: unknown) => void) => {
    try {
      const result = await action(req.body ?? {});
      res.status(httpStatus(result)).json(present(result));
    } catch (error) {
      next(error);
    }
  };
}

ewaybillRouter.post('/lookup', bind(lookupEwaybill));
ewaybillRouter.post('/details', bind(ewaybillDetails));
ewaybillRouter.post('/pdf', bind(ewaybillPdf));
ewaybillRouter.post('/from-irn', bind(ewaybillFromIrn));
ewaybillRouter.post('/consolidated', bind(consolidateEwaybills));
ewaybillRouter.post('/consolidated/details', bind(consolidatedDetails));
ewaybillRouter.post('/consolidated/regenerate', bind(regenerateConsolidated));
ewaybillRouter.post('/transporter/list', bind(transporterEwaybills));
ewaybillRouter.post('/other-party/list', bind(otherPartyEwaybills));
ewaybillRouter.post('/update-vehicle', bind(updateEwayVehicle));
ewaybillRouter.post('/update-transporter', bind(updateEwayTransporter));
ewaybillRouter.post('/extend-validity', bind(extendEwayValidity));
ewaybillRouter.post('/reject', bind(rejectEwaybill));
ewaybillRouter.post('/cancel', bind(cancelEwaybill));
ewaybillRouter.post('/close', bind(closeEwaybill));

function httpStatus(result: GstinResult) {
  if (result.status === 'GENERATED') return 200;
  if (result.status === 'NOT_SENT') return 400;
  if (result.httpStatus === 400 || result.httpStatus === 401 || result.httpStatus === 402 || result.httpStatus === 403 || result.httpStatus === 429 || result.httpStatus === 502) {
    return result.httpStatus;
  }
  return 502;
}

function present(result: GstinResult) {
  return {
    ok: result.status === 'GENERATED',
    status: result.status,
    message: result.message,
    retryable: result.retryable,
    alreadyExisted: result.alreadyExisted,
    ewaybillNo: result.ewayNo,
    data: result.response,
    error: result.status === 'GENERATED' ? undefined : result.message,
  };
}
