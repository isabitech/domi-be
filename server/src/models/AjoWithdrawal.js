import mongoose from 'mongoose';
import { AJO_WITHDRAWAL_STATUSES } from '../constants/ajoWithdrawals.js';
import { historySchema, section } from './applicationHistory.js';

const text = { type: String, required: true, trim: true };
const amount = { type: Number, required: true, min: 0 };
const day = { type: String, required: true }; // calendar day, YYYY-MM-DD
const userRef = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

const ajoWithdrawalSchema = new mongoose.Schema({
  reference: { type: String, required: true, unique: true, immutable: true },
  branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true, immutable: true },
  status: { type: String, enum: AJO_WITHDRAWAL_STATUSES, required: true },

  client: section({ name: text, phone: text, residentialAddress: text }),
  finance: section({ withdrawalAmount: amount, totalContributed: amount, charges: amount }),
  dates: section({ withdrawalDate: day, expectedDate: day }),
  bank: section({ accountName: text, accountNumber: text, bankName: text }),

  // Calculated by the server: total contributed - charges. This is the amount returned to the client.
  totalPayable: { type: Number, required: true },

  submittedBy: userRef, // latest submission
  submittedAt: { type: Date, required: true },
  approvedBy: userRef,
  approvedAt: Date,
  rejectedBy: userRef,
  rejectedAt: Date,
  rejectionReason: { type: String, trim: true, default: '' },
  completedBy: userRef,
  completedAt: Date,

  original: { type: mongoose.Schema.Types.Mixed, immutable: true }, // the form as first submitted
  history: [historySchema]
}, { timestamps: true, optimisticConcurrency: true });

ajoWithdrawalSchema.index({ branch: 1, status: 1, submittedAt: -1 });
ajoWithdrawalSchema.index({ status: 1, submittedAt: -1 });

export default mongoose.model('AjoWithdrawal', ajoWithdrawalSchema);
