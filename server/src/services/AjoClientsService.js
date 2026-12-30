import AjoClient from '../models/AjoClient.js';
import Branch from '../models/Branch.js';
import PhotoService from './PhotoService.js';
import RecycleBinService from './RecycleBinService.js';
import { logAudit, logExport, AUDIT_ACTIONS } from '../utils/audit.js';
import { lagosDay } from '../utils/lagosDate.js';
import { DuplicateError, ForbiddenError, NotFoundError, ValidationError } from '../utils/errors.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';
import { branchOf, branchScope, escapeRegex, ownsRecord } from '../utils/scope.js';

const FIELDS = [
  'clientName', 'phone', 'residentialAddress', 'averageContribution',
  'nextOfKinName', 'nextOfKinPhone', 'nextOfKinAddress', 'ajoType', 'joiningDate', 'boInCharge', 'bmInCharge'
];
const SEARCH_FIELDS = ['clientName', 'phone', 'nextOfKinName', 'nextOfKinPhone', 'boInCharge', 'bmInCharge'];

class AjoClientsService {
  static async findAccessible(req) {
    const client = await AjoClient.findById(req.params.id).populate('branch', 'name code');
    if (!client) throw new NotFoundError('Ajo client not found');
    if (!ownsRecord(req.user, client)) {
      throw new ForbiddenError('Not allowed to access this Ajo client');
    }
    return client;
  }

  static async ensureUnique({ clientName, phone, branch, excludeId }) {
    const duplicate = await AjoClient.exists({
      branch,
      phone,
      clientName: new RegExp(`^${escapeRegex(clientName)}$`, 'i'),
      ...(excludeId && { _id: { $ne: excludeId } })
    });
    if (duplicate) throw new DuplicateError('An Ajo client with this name and phone number already exists in this branch');
  }

  static listQuery(req) {
    const { search, ajoType } = req.query;
    const query = { ...branchScope(req), ...(ajoType && { ajoType }) };
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      query.$or = SEARCH_FIELDS.map((field) => ({ [field]: regex }));
    }
    return query;
  }

  static async exportRecords(req) {
    const { id } = req.query;
    const query = id ? { ...branchScope(req), _id: id } : AjoClientsService.listQuery(req);
    const records = await AjoClient.find(query).populate('branch', 'name code').populate('createdBy', 'name').sort({ createdAt: -1 }).lean();
    if (id && !records.length) throw new NotFoundError('Ajo client not found');
    logExport(req, 'ajo_client', records.length);
    return { records };
  }

  static async list(req) {
    const { page, limit, skip } = parsePagination(req.query);
    const query = AjoClientsService.listQuery(req);
    const [clients, total] = await Promise.all([
      AjoClient.find(query).populate('branch', 'name code').sort({ createdAt: -1 }).skip(skip).limit(limit),
      AjoClient.countDocuments(query)
    ]);
    return { clients, total, pagination: buildPaginationMeta(total, page, limit) };
  }

  static async getById(req) {
    const client = await AjoClientsService.findAccessible(req);
    await client.populate([{ path: 'createdBy', select: 'name' }, { path: 'updatedBy', select: 'name' }]);
    return { client };
  }

  static async sendPhoto(req, res) {
    const client = await AjoClientsService.findAccessible(req);
    await PhotoService.send(res, client.photo);
  }

  static async create(req) {
    let branch = branchOf(req.user);
    if (req.user.role !== 'BR') {
      branch = req.body.branchId;
      if (!branch) throw new ValidationError('branchId is required');
      if (!await Branch.exists({ _id: branch })) throw new NotFoundError('Branch not found');
    }
    if (!branch) throw new ForbiddenError('No branch is assigned to this account');

    const data = Object.fromEntries(FIELDS.map((field) => [field, req.body[field]]));
    data.joiningDate ||= lagosDay();
    await AjoClientsService.ensureUnique({ ...data, branch });
    const photo = req.body.photo ? await PhotoService.save(req.body.photo, req.user.id) : null;

    const client = await AjoClient.create({ ...data, photo, branch, createdBy: req.user.id, updatedBy: req.user.id });
    AjoClientsService.audit(req, AUDIT_ACTIONS.CREATE, client, null);
    await client.populate('branch', 'name code');
    return { client };
  }

  static async update(req) {
    const client = await AjoClientsService.findAccessible(req);
    const before = client.toObject();
    FIELDS.forEach((field) => { if (req.body[field] !== undefined) client[field] = req.body[field]; });
    await AjoClientsService.ensureUnique({
      clientName: client.clientName, phone: client.phone, branch: client.branch._id, excludeId: client._id
    });

    // photo: data URL = replace, null = remove, absent = keep
    const oldPhoto = client.photo;
    if (req.body.photo !== undefined) {
      client.photo = req.body.photo ? await PhotoService.save(req.body.photo, req.user.id) : null;
    }
    client.updatedBy = req.user.id;
    await client.save();
    if (req.body.photo !== undefined) await PhotoService.remove(oldPhoto);

    AjoClientsService.audit(req, AUDIT_ACTIONS.UPDATE, client, before);
    return { client };
  }

  static async delete(req) {
    const client = await AjoClientsService.findAccessible(req);
    await RecycleBinService.moveToBin(req, 'ajo', client);
  }

  // Total registered clients and the number per branch (branches without any show 0).
  static async stats(req) {
    const scope = branchScope(req);
    const branchFilter = scope.branch ? { _id: scope.branch } : {};
    const branches = await Branch.find(branchFilter).select('name code').sort({ name: 1 }).lean();
    const counts = await AjoClient.aggregate([
      { $match: { branch: { $in: branches.map((b) => b._id) } } },
      { $group: { _id: '$branch', total: { $sum: 1 } } }
    ]);
    const byBranch = new Map(counts.map((row) => [row._id.toString(), row.total]));
    const rows = branches.map((b) => ({
      branchId: b._id, branchName: b.name, branchCode: b.code, totalClients: byBranch.get(b._id.toString()) || 0
    }));
    return { totalClients: rows.reduce((sum, row) => sum + row.totalClients, 0), branches: rows };
  }

  static audit(req, action, client, before) {
    req.activity = { branchId: (client.branch?._id || client.branch).toString(), detail: client.clientName };
    logAudit({
      user: req.user,
      action,
      resource: 'ajo_client',
      resourceId: client._id.toString(),
      oldDoc: before,
      newDoc: client.toObject(),
      req,
      extra: { branchId: (client.branch?._id || client.branch).toString() }
    });
  }
}

export default AjoClientsService;
