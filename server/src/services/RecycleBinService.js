import Client from '../models/Client.js';
import AjoClient from '../models/AjoClient.js';
import RegClient from '../models/RegClient.js';
import Branch from '../models/Branch.js';
import PhotoService from './PhotoService.js';
import { logAudit, logExport, AUDIT_ACTIONS } from '../utils/audit.js';
import { DuplicateError, ForbiddenError, NotFoundError, ValidationError } from '../utils/errors.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';
import { branchScope, escapeRegex, ownsRecord } from '../utils/scope.js';

const TYPES = {
  loan: { model: Client, phoneField: 'clientPhone', resource: 'client', label: 'client' },
  ajo: { model: AjoClient, phoneField: 'phone', resource: 'ajo_client', label: 'Ajo client' },
  reg: { model: RegClient, phoneField: 'phone', resource: 'reg_client', label: 'Reg client' }
};
export const RECYCLE_BIN_TYPES = Object.keys(TYPES);

class RecycleBinService {
  static scope(req) {
    return { deletedAt: { $ne: null }, ...branchScope(req) };
  }

  static listQuery(req) {
    const { phoneField } = TYPES[req.params.type];
    const query = RecycleBinService.scope(req);
    if (req.query.search) {
      const regex = new RegExp(escapeRegex(req.query.search), 'i');
      query.$or = [{ clientName: regex }, { [phoneField]: regex }];
    }
    return query;
  }

  // Downloads deleted clients without restoring them: one (?id=) or all that match the filters.
  static async exportRecords(req) {
    const { model, resource, label } = TYPES[req.params.type];
    const { id } = req.query;
    const records = await model.find(id ? { ...RecycleBinService.scope(req), _id: id } : RecycleBinService.listQuery(req))
      .populate('branch', 'name code').populate('deletedBy', 'name').populate('createdBy', 'name').sort({ deletedAt: -1 }).lean();
    if (id && !records.length) throw new NotFoundError(`This ${label} is not in the Recycle Bin`);
    logExport(req, `deleted_${resource}`, records.length);
    return { records };
  }

  static async list(req) {
    const { model, phoneField } = TYPES[req.params.type];
    const { page, limit, skip } = parsePagination(req.query);
    const query = RecycleBinService.listQuery(req);
    const [records, total] = await Promise.all([
      model.find(query).populate('branch', 'name code').populate('deletedBy', 'name')
        .sort({ deletedAt: -1 }).skip(skip).limit(limit).lean(),
      model.countDocuments(query)
    ]);
    return {
      records: records.map((record) => ({ ...record, phone: record[phoneField] })),
      total,
      pagination: buildPaginationMeta(total, page, limit)
    };
  }

  static async counts(req) {
    const query = RecycleBinService.scope(req);
    const totals = await Promise.all(RECYCLE_BIN_TYPES.map((type) => TYPES[type].model.countDocuments(query)));
    return Object.fromEntries(RECYCLE_BIN_TYPES.map((type, index) => [type, totals[index]]));
  }

  static async findDeleted(req) {
    const { model, label } = TYPES[req.params.type];
    const record = await model.findOne({ _id: req.params.id, deletedAt: { $ne: null } }).lean();
    if (!record) throw new NotFoundError(`This ${label} is not in the Recycle Bin`);
    if (!ownsRecord(req.user, record)) {
      throw new ForbiddenError('Not allowed to access records of another branch');
    }
    return record;
  }

  static async restore(req) {
    const { model, phoneField, label } = TYPES[req.params.type];
    const record = await RecycleBinService.findDeleted(req);

    if (!await Branch.exists({ _id: record.branch })) {
      throw new ValidationError('The branch of this record no longer exists, so it cannot be restored');
    }
    const duplicate = record.clientName && await model.exists({
      branch: record.branch,
      [phoneField]: record[phoneField],
      clientName: new RegExp(`^${escapeRegex(record.clientName)}$`, 'i')
    });
    if (duplicate) {
      throw new DuplicateError(`An active ${label} with the same name and phone number already exists in this branch`);
    }

    await model.restoreFromBin(record._id, req.user.id);
    RecycleBinService.audit(req, req.params.type, record, 'RESTORE');
  }

  static async destroy(req) {
    const { model } = TYPES[req.params.type];
    const record = await RecycleBinService.findDeleted(req);
    const { deletedCount } = await model.deleteOne({ _id: record._id, deletedAt: { $ne: null } });
    if (!deletedCount) throw new NotFoundError('This record is no longer in the Recycle Bin');
    await PhotoService.remove(record.photo);
    // The loan client record a Reg client was moved from is part of the same client.
    if (record.sourceClient) await Client.deleteOne({ _id: record.sourceClient, movedToReg: record._id });
    RecycleBinService.audit(req, req.params.type, record, 'PERMANENT_DELETE');
  }

  // Called by the client modules after they have checked access.
  static async moveToBin(req, type, record) {
    await TYPES[type].model.moveToBin(record._id, req.user.id);
    RecycleBinService.audit(req, type, record, AUDIT_ACTIONS.DELETE);
  }

  // Only the name is logged: a permanently deleted client's details must not survive in the logs.
  static audit(req, type, record, action) {
    req.activity = { branchId: (record.branch?._id || record.branch)?.toString(), detail: record.clientName };
    logAudit({
      user: req.user,
      action,
      resource: TYPES[type].resource,
      resourceId: record._id.toString(),
      req,
      enableDiff: false,
      extra: { branchId: (record.branch?._id || record.branch)?.toString(), clientName: record.clientName }
    });
  }
}

export default RecycleBinService;
