import mongoose from 'mongoose';
import Client from '../models/Client.js';
import Branch from '../models/Branch.js';
import RecycleBinService from './RecycleBinService.js';
import { GENDERS, LOAN_TYPES } from '../constants/loanTypes.js';
import { logExport } from '../utils/audit.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../utils/errors.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';
import { branchScope } from '../utils/scope.js';

const CATEGORIES = ['loan_only', 'savings_only', 'loan_and_savings'];

const SEARCH_FIELDS = [
  'union',
  'clientName',
  'clientPhone',
  'clientNickName',
  'guarantorName',
  'guarantorPhone',
  'guarantorNickName',
  'partnerReferrerName',
  'partnerReferrerPhone',
  'partnerReferrerNickName',
  'boInCharge',
  'bmInCharge'
];

class ClientsService {
  static phonePattern = /^[0-9+\-\s()]{7,20}$/;

  static ensurePhone(value, fieldName, allowNone = false) {
    const normalized = String(value).trim();
    if (allowNone && normalized.toLowerCase() === 'none') {
      return;
    }
    if (!value || !ClientsService.phonePattern.test(String(value).trim())) {
      throw new ValidationError(`${fieldName} has invalid format`);
    }
  }

  static enforceRole(user) {
    if (!user || !['BR', 'HO', 'admin'].includes(user.role)) {
      throw new ForbiddenError('Access denied for clients module');
    }
  }

  static async resolveBranchForCreate(user, branchId) {
    if (user.role === 'BR') {
      return user.branch?._id || user.branch;
    }

    if (!branchId) {
      throw new ValidationError('branchId is required for HO/admin create');
    }

    const exists = await Branch.exists({ _id: branchId });
    if (!exists) throw new NotFoundError('Branch not found');
    return branchId;
  }

  static canAccessClient(user, clientDoc) {
    if (user.role === 'admin' || user.role === 'HO') return true;
    if (user.role === 'BR') {
      const ownBranch = (user.branch?._id || user.branch)?.toString();
      return ownBranch && ownBranch === (clientDoc.branch?._id || clientDoc.branch)?.toString();
    }
    return false;
  }

  static normalizePayload(payload = {}, isPartial = false) {
    const data = {};
    const fields = [
      'union',
      'clientName',
      'clientPhone',
      'clientNickName',
      'guarantorName',
      'guarantorPhone',
      'guarantorNickName',
      'partnerReferrerName',
      'partnerReferrerPhone',
      'partnerReferrerNickName',
      'status',
      'clientCategory',
      'disbursementDate',
      'clientAddress',
      'guarantorAddress',
      'gender',
      'loanType',
      'dueDate',
      'boInCharge',
      'bmInCharge'
    ];

    fields.forEach((field) => {
      if (payload[field] !== undefined) {
        if (field === 'partnerReferrerNickName' && payload[field] === null) {
          data[field] = '';
        } else {
          data[field] = typeof payload[field] === 'string' ? payload[field].trim() : payload[field];
        }
      }
    });

    if (!isPartial) {
      const requiredFields = [
        'union',
        'clientName',
        'clientPhone',
        'guarantorName',
        'guarantorPhone',
        'partnerReferrerName',
        'partnerReferrerPhone',
        'boInCharge',
        'bmInCharge'
      ];
      requiredFields.forEach((field) => {
        if (!data[field]) {
          throw new ValidationError(`${field} is required`);
        }
      });
    }

    if (data.clientPhone !== undefined) ClientsService.ensurePhone(data.clientPhone, 'clientPhone');
    if (data.guarantorPhone !== undefined) ClientsService.ensurePhone(data.guarantorPhone, 'guarantorPhone');
    if (data.partnerReferrerPhone !== undefined) {
      ClientsService.ensurePhone(data.partnerReferrerPhone, 'partnerReferrerPhone', true);
    }

    ['disbursementDate', 'dueDate'].forEach((field) => {
      if (data[field] === undefined) return;
      if (data[field] === null || data[field] === '') {
        data[field] = null;
      } else if (typeof data[field] === 'string') {
        const parsedDate = new Date(data[field]);
        if (Number.isNaN(parsedDate.getTime())) {
          throw new ValidationError(`${field} must be a valid date`);
        }
        data[field] = parsedDate;
      }
    });

    // null or '' clears the value
    ['gender', 'loanType'].forEach((field) => {
      if (data[field] === null || data[field] === '') data[field] = undefined;
    });
    if (data.gender && !GENDERS.includes(data.gender)) {
      throw new ValidationError('gender must be male or female');
    }
    if (data.loanType && !LOAN_TYPES.includes(data.loanType)) {
      throw new ValidationError(`loanType must be one of ${LOAN_TYPES.join(', ')}`);
    }

    if (data.status && !['active', 'inactive'].includes(data.status)) {
      throw new ValidationError('status must be active or inactive');
    }

    if (data.clientCategory && !['loan_only', 'savings_only', 'loan_and_savings'].includes(data.clientCategory)) {
      throw new ValidationError('clientCategory must be one of loan_only, savings_only, loan_and_savings');
    }

    return data;
  }

  static listQuery(req) {
    const { branchId, search, status } = req.query;
    const query = {};

    if (req.user.role === 'BR') {
      query.branch = req.user.branch?._id || req.user.branch;
    } else if (branchId) {
      query.branch = branchId;
    }

    if (status) query.status = status;

    if (search) {
      const regex = { $regex: search, $options: 'i' };
      query.$or = SEARCH_FIELDS.map((field) => ({ [field]: regex }));
    }

    return query;
  }

  static mapClient(clientDoc) {
    const item = clientDoc.toObject ? clientDoc.toObject() : clientDoc;
    return {
      ...item,
      branchId: item.branch?._id || item.branch
    };
  }

  static async list(req) {
    ClientsService.enforceRole(req.user);

    const { page, limit, skip } = parsePagination(req.query);
    const query = ClientsService.listQuery(req);

    const [clients, total] = await Promise.all([
      Client.find(query)
        .populate('branch', 'name code')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      Client.countDocuments(query)
    ]);

    const mapped = clients.map((doc) => ClientsService.mapClient(doc));

    return {
      clients: mapped,
      count: mapped.length,
      total,
      pagination: buildPaginationMeta(total, page, limit)
    };
  }

  static async exportRecords(req) {
    ClientsService.enforceRole(req.user);
    const { id } = req.query;
    const query = id ? { ...branchScope(req), _id: id } : ClientsService.listQuery(req);
    const records = await Client.find(query)
      .populate('branch', 'name code').populate('createdBy', 'name').sort({ createdAt: -1 }).lean();
    if (id && !records.length) throw new NotFoundError('Client not found');
    logExport(req, 'client', records.length);
    return { records };
  }

  static async getById(req) {
    ClientsService.enforceRole(req.user);

    const client = await Client.findById(req.params.id).populate('branch', 'name code');
    if (!client) throw new NotFoundError('Client not found');

    if (!ClientsService.canAccessClient(req.user, client)) {
      throw new ForbiddenError('Not allowed to access this client');
    }

    return { client: ClientsService.mapClient(client) };
  }

  static async create(req) {
    ClientsService.enforceRole(req.user);

    const payload = ClientsService.normalizePayload(req.body, false);
    const branch = await ClientsService.resolveBranchForCreate(req.user, req.body.branchId);

    const client = await Client.create({
      ...payload,
      branch,
      createdBy: req.user.id,
      updatedBy: req.user.id
    });

    await client.populate('branch', 'name code');

    return { client: ClientsService.mapClient(client) };
  }

  static async update(req) {
    ClientsService.enforceRole(req.user);

    const client = await Client.findById(req.params.id);
    if (!client) throw new NotFoundError('Client not found');

    if (!ClientsService.canAccessClient(req.user, client)) {
      throw new ForbiddenError('Not allowed to update this client');
    }

    const payload = ClientsService.normalizePayload(req.body, true);

    Object.keys(payload).forEach((key) => {
      client[key] = payload[key];
    });

    if ((req.user.role === 'HO' || req.user.role === 'admin') && req.body.branchId) {
      if (!mongoose.isValidObjectId(req.body.branchId)) {
        throw new ValidationError('Invalid branchId');
      }
      const exists = await Branch.exists({ _id: req.body.branchId });
      if (!exists) throw new NotFoundError('Branch not found');
      client.branch = req.body.branchId;
    }

    client.updatedBy = req.user.id;

    await client.save();
    await client.populate('branch', 'name code');

    return { client: ClientsService.mapClient(client) };
  }

  static async delete(req) {
    ClientsService.enforceRole(req.user);

    const client = await Client.findById(req.params.id);
    if (!client) throw new NotFoundError('Client not found');

    if (!ClientsService.canAccessClient(req.user, client)) {
      throw new ForbiddenError('Not allowed to delete this client');
    }

    await RecycleBinService.moveToBin(req, 'loan', client);
  }

  // Client numbers by gender and loan type: overall and per branch.
  // Branch users get their own branch; Head Office gets all branches or the one in ?branchId.
  static async stats(req) {
    ClientsService.enforceRole(req.user);

    const match = {};
    if (req.user.role === 'BR') {
      match.branch = req.user.branch?._id || req.user.branch;
    } else if (req.query.branchId) {
      match.branch = new mongoose.Types.ObjectId(req.query.branchId);
    }

    const countIf = (field, value) => ({ $sum: { $cond: [{ $eq: [`$${field}`, value] }, 1, 0] } });
    const counters = {
      total: { $sum: 1 },
      ...Object.fromEntries([
        ...GENDERS.map((g) => [g, countIf('gender', g)]),
        ...LOAN_TYPES.map((t) => [t, countIf('loanType', t)]),
        ...CATEGORIES.map((c) => [c, countIf('clientCategory', c)]),
        ['inactive', countIf('status', 'inactive')]
      ])
    };

    const rows = await Client.aggregate([
      { $match: match },
      { $group: { _id: '$branch', ...counters } },
      { $lookup: { from: 'branches', localField: '_id', foreignField: '_id', as: 'branch' } },
      { $unwind: { path: '$branch', preserveNullAndEmptyArrays: true } },
      { $sort: { 'branch.name': 1 } }
    ]);

    const shape = (row) => {
      const pick = (keys) => Object.fromEntries(keys.map((key) => [key, row[key] || 0]));
      const total = row.total || 0;
      const gender = pick(GENDERS);
      const loanTypes = pick(LOAN_TYPES);
      const missing = (group) => total - Object.values(group).reduce((sum, n) => sum + n, 0);
      return {
        totalClients: total,
        // records without a status count as active, as in the client list
        status: { active: total - (row.inactive || 0), inactive: row.inactive || 0 },
        categories: pick(CATEGORIES),
        gender: { ...gender, notRecorded: missing(gender) },
        loanTypes: { ...loanTypes, notRecorded: missing(loanTypes) }
      };
    };

    const overall = rows.reduce((sum, row) => {
      Object.keys(counters).forEach((key) => { sum[key] = (sum[key] || 0) + row[key]; });
      return sum;
    }, {});

    return {
      ...shape(overall),
      branches: rows.map((row) => ({
        branchId: row._id,
        branchName: row.branch?.name || 'Unknown branch',
        ...shape(row)
      }))
    };
  }

  static async summary(req) {
    ClientsService.enforceRole(req.user);

    const match = {};
    if (req.user.role === 'BR') {
      match.branch = req.user.branch?._id || req.user.branch;
    }

    const rows = await Client.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$branch',
          totalClients: { $sum: 1 }
        }
      },
      {
        $lookup: {
          from: 'branches',
          localField: '_id',
          foreignField: '_id',
          as: 'branch'
        }
      },
      { $unwind: '$branch' },
      {
        $project: {
          _id: 0,
          branchId: '$_id',
          branchName: '$branch.name',
          branchCode: '$branch.code',
          totalClients: 1
        }
      },
      { $sort: { branchName: 1 } }
    ]);

    const totalClients = rows.reduce((sum, row) => sum + (row.totalClients || 0), 0);

    return {
      totalClients,
      branches: rows
    };
  }
}

export default ClientsService;
