import mongoose from 'mongoose';
import Branch from '../models/Branch.js';
import User from '../models/User.js';
import Client from '../models/Client.js';
import AjoWithdrawal from '../models/AjoWithdrawal.js';
import RegClient from '../models/RegClient.js';
import LoanApplication from '../models/LoanApplication.js';
import { logAudit, AUDIT_ACTIONS } from '../utils/audit.js';
import { DuplicateError, NotFoundError, ValidationError } from '../utils/errors.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';

class BranchService {
    async listBranches(query = {}) {
        const { page, limit, skip } = parsePagination(query);
        const searchFilter = query.search
            ? {
                    $or: [
                        { name: { $regex: query.search, $options: 'i' } },
                        { code: { $regex: query.search, $options: 'i' } }
                    ]
                }
            : {};

        const branches = await Branch.find(searchFilter)
            .populate('manager', 'name email')
            .skip(skip)
            .limit(limit)
            .sort({ name: 1 });

        const total = await Branch.countDocuments(searchFilter);

        const branchIds = branches.map((branch) => branch._id);
        const clientCounts = branchIds.length
            ? await Client.aggregate([
                { $match: { branch: { $in: branchIds } } },
                { $group: { _id: '$branch', totalClients: { $sum: 1 } } }
            ])
            : [];

        const clientCountMap = new Map(
            clientCounts.map((item) => [item._id.toString(), item.totalClients || 0])
        );

        const enrichedBranches = branches.map((branchDoc) => {
            const branch = branchDoc.toObject();
            branch.totalClients = clientCountMap.get(branch._id.toString()) || 0;
            return branch;
        });

        return {
            count: enrichedBranches.length,
            total,
            pagination: buildPaginationMeta(total, page, limit),
            branches: enrichedBranches
        };
    }

    async getBranchById(id) {
        const branch = await Branch.findById(id).populate('manager', 'name email');
        if (!branch) throw new NotFoundError('Branch not found');
        return branch;
    }

    async ensureBranchUniqueness(name, code, excludeId) {
        const filters = [];
        if (name) filters.push({ name: name.trim() });
        if (code) filters.push({ code: code.trim() });
        if (!filters.length) return;
        const query = { $or: filters };
        if (excludeId) query._id = { $ne: excludeId };
        const conflict = await Branch.findOne(query);
        if (conflict) throw new DuplicateError('Branch with this name or code already exists');
    }

    async ensureManagerUniqueness(email, username) {
        const checks = [{ email: email.toLowerCase() }];
        if (username) checks.push({ username });
        const conflict = await User.findOne({ $or: checks });
        if (conflict) throw new DuplicateError('Manager user with this email or username already exists');
    }

    formatAddress(address) {
        if (!address) return undefined;
        if (typeof address === 'string') return { street: address };
        return address;
    }

    async createBranch(payload, actor, reqMeta) {
        const {
            name,
            code,
            address,
            phone,
            email,
            managerName,
            managerUsername,
            managerEmail,
            managerPassword,
            operationHours,
            dailyLimit,
            previousLoanTotal = 0,
            previousSavingsTotal = 0,
            previousDisbursement = 0
        } = payload;

        await this.ensureBranchUniqueness(name, code);

        const usernameCandidate = (managerUsername || managerEmail?.split('@')[0] || '').trim() || undefined;
        await this.ensureManagerUniqueness(managerEmail, usernameCandidate);

        const session = await mongoose.startSession();
        let branch;

        await session
            .withTransaction(async () => {
                const [managerUser] = await User.create(
                    [
                        {
                            name: managerName.trim(),
                            username: usernameCandidate,
                            email: managerEmail.toLowerCase(),
                            password: managerPassword,
                            role: 'BR'
                        }
                    ],
                    { session }
                );

                const [createdBranch] = await Branch.create(
                    [
                        {
                            name: name.trim(),
                            code: code.trim(),
                            address: this.formatAddress(address),
                            phone,
                            email,
                            manager: managerUser._id,
                            managerEmail,
                            operationHours,
                            dailyLimit,
                            previousLoanTotal,
                            previousSavingsTotal,
                            previousDisbursement
                        }
                    ],
                    { session }
                );

                await User.updateOne({ _id: managerUser._id }, { branch: createdBranch._id }, { session });
                branch = createdBranch;
            })
            .finally(() => session.endSession());

        await branch.populate('manager', 'name email');
        const sanitizedBranch = branch.toObject();
        delete sanitizedBranch.managerPassword;
        logAudit({
            user: actor,
            action: AUDIT_ACTIONS.CREATE,
            resource: 'branch',
            resourceId: branch._id.toString(),
            oldDoc: null,
            newDoc: sanitizedBranch,
            req: reqMeta,
            extra: { branchId: branch._id.toString(), branchCode: branch.code }
        });
        return sanitizedBranch;
    }

    async updateBranch(id, payload, actor, reqMeta) {
        const { name, code, address, phone, email, manager } = payload;

        const branch = await Branch.findById(id);
        if (!branch) throw new NotFoundError('Branch not found');
        const oldSnapshot = branch.toObject();

        await this.ensureBranchUniqueness(name, code, id);

        if (manager) {
            const managerUser = await User.findById(manager);
            if (!managerUser) throw new ValidationError('Manager user not found');
        }

        if (name) branch.name = name.trim();
        if (code) branch.code = code.trim();
        if (address !== undefined) branch.address = this.formatAddress(address);
        if (phone !== undefined) branch.phone = phone;
        if (email !== undefined) branch.email = email;
        if (manager !== undefined) branch.manager = manager;

        await branch.save();
        await branch.populate('manager', 'name email');

        logAudit({
            user: actor,
            action: AUDIT_ACTIONS.UPDATE,
            resource: 'branch',
            resourceId: branch._id.toString(),
            oldDoc: oldSnapshot,
            newDoc: branch.toObject(),
            req: reqMeta,
            extra: { branchId: branch._id.toString(), branchCode: branch.code }
        });

        return branch;
    }

    async deleteBranch(id, actor, reqMeta) {
        const branch = await Branch.findById(id);
        if (!branch) throw new NotFoundError('Branch not found');
        if (await LoanApplication.exists({ branch: id }) || await AjoWithdrawal.exists({ branch: id })
            || await RegClient.exists({ branch: id })) {
            throw new ValidationError('This branch has loan applications, Ajo withdrawals or Reg clients and cannot be deleted. Deactivate it instead');
        }
        const oldSnapshot = branch.toObject();

        // Delete branch users who only had this branch; keep the others on their remaining branches.
        const members = await User.find({ $or: [{ branch: id }, { branches: id }] });
        for (const member of members) {
            const remaining = (member.branches || []).filter((b) => b.toString() !== id.toString());
            if (member.role === 'BR' && !remaining.length && (!member.branch || member.branch.toString() === id.toString())) {
                await User.deleteOne({ _id: member._id });
                continue;
            }
            if (member.branches) member.branches = remaining;
            if (member.branch?.toString() === id.toString()) member.branch = remaining[0];
            await member.save({ validateModifiedOnly: true });
        }

        await Branch.findByIdAndDelete(id);
        logAudit({
            user: actor,
            action: AUDIT_ACTIONS.DELETE,
            resource: 'branch',
            resourceId: branch._id.toString(),
            oldDoc: oldSnapshot,
            newDoc: null,
            req: reqMeta,
            extra: { branchId: branch._id.toString(), branchCode: branch.code }
        });
    }

    async toggleStatus(id, actor, reqMeta) {
        const branch = await Branch.findById(id);
        if (!branch) throw new NotFoundError('Branch not found');
        const oldSnapshot = branch.toObject();

        branch.isActive = !branch.isActive;
        await branch.save();

        logAudit({
            user: actor,
            action: AUDIT_ACTIONS.STATUS,
            resource: 'branch',
            resourceId: branch._id.toString(),
            oldDoc: oldSnapshot,
            newDoc: branch.toObject(),
            req: reqMeta,
            extra: { branchId: branch._id.toString(), branchCode: branch.code, status: branch.isActive }
        });

        return branch;
    }
}

export default new BranchService();
