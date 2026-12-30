import mongoose from 'mongoose';
import Branch from '../models/Branch.js';
import Client from '../models/Client.js';
import RegClient from '../models/RegClient.js';
import RecycleBinService from './RecycleBinService.js';
import { logAudit, logExport, AUDIT_ACTIONS } from '../utils/audit.js';
import { DuplicateError, ForbiddenError, NotFoundError, ValidationError } from '../utils/errors.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';
import { branchScope, cents, escapeRegex, ownsRecord } from '../utils/scope.js';

const FIELDS = [
  'clientName', 'phone', 'residentialAddress', 'guarantorName', 'guarantorPhone', 'guarantorAddress',
  'reason', 'savingsAmount', 'loanAmount', 'boInCharge', 'bmInCharge'
];
const SEARCH_FIELDS = ['clientName', 'phone', 'guarantorName', 'guarantorPhone', 'boInCharge', 'bmInCharge'];

// Positive: the client still owes this much. Negative: this much is payable to the client.
const withBalance = (client) => ({ ...client, balance: cents(client.loanAmount - client.savingsAmount) });

class RegClientsService {
  static listQuery(req) {
    const { search, reason } = req.query;
    const query = { ...branchScope(req), ...(reason && { reason }) };
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      query.$or = SEARCH_FIELDS.map((field) => ({ [field]: regex }));
    }
    return query;
  }

  // The totals cover every client that matches the filters, not only the page shown.
  static async totals(query) {
    const match = { ...query, ...(query.branch && { branch: new mongoose.Types.ObjectId(query.branch) }) };
    const balance = { $subtract: ['$loanAmount', '$savingsAmount'] };
    const [sum] = await RegClient.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          savings: { $sum: '$savingsAmount' },
          loan: { $sum: '$loanAmount' },
          owedByClients: { $sum: { $max: [0, balance] } },
          payableToClients: { $sum: { $max: [0, { $multiply: [balance, -1] }] } }
        }
      }
    ]);
    const { savings = 0, loan = 0, owedByClients = 0, payableToClients = 0 } = sum || {};
    return {
      savings: cents(savings),
      loan: cents(loan),
      grossOutstanding: cents(loan - savings),
      owedByClients: cents(owedByClients),
      payableToClients: cents(payableToClients)
    };
  }

  static async list(req) {
    const { page, limit, skip } = parsePagination(req.query);
    const query = this.listQuery(req);
    const [clients, total, totals] = await Promise.all([
      RegClient.find(query).populate('branch', 'name code').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      RegClient.countDocuments(query),
      this.totals(query)
    ]);
    return { clients: clients.map(withBalance), total, totals, pagination: buildPaginationMeta(total, page, limit) };
  }

  static async exportRecords(req) {
    const { id } = req.query;
    const query = id ? { ...branchScope(req), _id: id } : this.listQuery(req);
    const records = await RegClient.find(query).populate('branch', 'name code').populate('createdBy', 'name').sort({ createdAt: -1 }).lean();
    if (id && !records.length) throw new NotFoundError('Reg client not found');
    logExport(req, 'reg_client', records.length);
    return { records: records.map(withBalance) };
  }

  static async findAccessible(req) {
    const client = await RegClient.findById(req.params.id);
    if (!client) throw new NotFoundError('Reg client not found');
    if (!ownsRecord(req.user, client)) throw new ForbiddenError('Not allowed to access this Reg client');
    return client;
  }

  static async present(client) {
    await client.populate('branch', 'name code');
    return { client: withBalance(client.toObject()) };
  }

  // Either moves a loan client (clientId) or records a client who is not on the Loan Clients list.
  static async create(req) {
    const { clientId } = req.body;
    let source = null;
    let { branch } = branchScope({ user: req.user, query: { branchId: req.body.branchId } });
    if (clientId) {
      source = await Client.findById(clientId).select('branch').lean();
      if (!source) throw new NotFoundError('This client is not on the Loan Clients list. They may have been moved or deleted already');
      if (!ownsRecord(req.user, source)) throw new ForbiddenError('Not allowed to move this client');
      branch = source.branch;
    }
    if (!branch) throw new ValidationError('branchId is required');
    if (!await Branch.exists({ _id: branch })) throw new NotFoundError('Branch not found');

    const client = await RegClient.create({
      ...Object.fromEntries(FIELDS.map((field) => [field, req.body[field]])),
      branch,
      sourceClient: source?._id,
      createdBy: req.user.id,
      updatedBy: req.user.id
    });
    if (source) {
      const { modifiedCount } = await Client.updateOne(
        { _id: source._id, movedToReg: null, deletedAt: null },
        { $set: { movedToReg: client._id, updatedBy: req.user.id } }
      );
      if (!modifiedCount) {
        await RegClient.deleteOne({ _id: client._id });
        throw new DuplicateError('This client has already been moved or deleted');
      }
    }
    this.audit(req, AUDIT_ACTIONS.CREATE, client);
    return this.present(client);
  }

  static async update(req) {
    const client = await this.findAccessible(req);
    const before = client.toObject();
    FIELDS.forEach((field) => { if (req.body[field] !== undefined) client[field] = req.body[field]; });
    client.updatedBy = req.user.id;
    await client.save();
    this.audit(req, AUDIT_ACTIONS.UPDATE, client, before);
    return this.present(client);
  }

  // Undoes a move: the original record is active again and this one goes to the Recycle Bin.
  static async returnToLoanClients(req) {
    const client = await this.findAccessible(req);
    if (!client.sourceClient) throw new ValidationError('This client was not moved from Loan Clients, so there is no record to return');
    const { matchedCount } = await Client.updateOne(
      { _id: client.sourceClient, movedToReg: client._id },
      { $set: { movedToReg: null, updatedBy: req.user.id } }
    );
    if (!matchedCount) throw new NotFoundError('The original loan client record no longer exists');
    // Unlinked, so restoring this record later cannot take the client out of Loan Clients again.
    await RegClient.updateOne({ _id: client._id }, { $set: { sourceClient: null } });
    await RecycleBinService.moveToBin(req, 'reg', client);
  }

  static async delete(req) {
    await RecycleBinService.moveToBin(req, 'reg', await this.findAccessible(req));
  }

  static audit(req, action, client, before = null) {
    const branchId = (client.branch?._id || client.branch).toString();
    req.activity = { branchId, detail: client.clientName };
    logAudit({
      user: req.user, action, resource: 'reg_client', resourceId: client._id.toString(),
      oldDoc: before, newDoc: client.toObject(), req, extra: { branchId }
    });
  }
}

export default RegClientsService;
