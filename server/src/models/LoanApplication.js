import mongoose from 'mongoose';
import { historySchema, section } from './applicationHistory.js';
import { GENDERS, ID_TYPES, LOAN_STATUSES, LOAN_TYPES, MARITAL_STATUSES } from '../constants/loanTypes.js';

const text = { type: String, required: true, trim: true };
const optionalText = { type: String, trim: true, default: '' };
const amount = { type: Number, required: true, min: 0 };
const userRef = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };
const day = { type: String, default: null }; // calendar day, YYYY-MM-DD

const loanApplicationSchema = new mongoose.Schema({
  reference: { type: String, required: true, unique: true, immutable: true },
  branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true, immutable: true },
  status: { type: String, enum: LOAN_STATUSES, required: true },

  borrower: section({
    fullName: text,
    phone: text,
    gender: { type: String, enum: GENDERS, required: true },
    idType: { type: String, enum: ID_TYPES, required: true },
    idNumber: text,
    residentialAddress: text,
    businessAddress: text,
    occupation: text,
    age: amount,
    dependants: amount,
    maritalStatus: { type: String, enum: MARITAL_STATUSES, required: true },
    businessDuration: text,
    averageMonthlyIncome: amount,
    religion: text,
    membershipDate: day,
    loanNumber: text
  }),
  guarantor: section({
    fullName: text,
    phone: text,
    residentialAddress: text,
    businessAddress: text,
    occupation: text,
    age: amount,
    dependants: amount,
    relationship: text
  }),
  previousLoan: section({
    lastLoanDate: day,
    lastLoanAmount: { type: Number, min: 0, default: null },
    currentSavingsBalance: amount
  }),
  loan: section({
    amountApplied: amount,
    loanType: { type: String, enum: LOAN_TYPES, required: true },
    outstandingLoan: amount,
    savings: amount,
    insurance: amount,
    form: amount,
    registration: amount,
    fines: amount
  }),
  bank: section({ accountNumber: text, accountName: text, bankName: text }),
  photo: { type: mongoose.Schema.Types.ObjectId, ref: 'Photo', default: null },

  // Always calculated by the server. The net may be zero or negative.
  totalDeductions: { type: Number, required: true },
  netPayable: { type: Number, required: true },

  submittedBy: userRef, // latest submission
  submittedAt: { type: Date, required: true },
  branchApprovedBy: userRef,
  branchApprovedAt: Date,
  approvedBy: userRef,
  approvedAt: Date,
  rejectedBy: userRef,
  rejectedAt: Date,
  rejectedStage: { type: String, enum: ['branch', 'head_office'] },
  rejectionReason: optionalText,
  disbursedBy: userRef,
  disbursedAt: Date, // when the disbursement was confirmed
  disbursementDate: day, // the day the money was paid; decides the month

  original: { type: mongoose.Schema.Types.Mixed, immutable: true }, // the form as first submitted
  photos: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Photo' }], // every photograph used, for the history
  history: [historySchema]
}, { timestamps: true, optimisticConcurrency: true });

loanApplicationSchema.index({ branch: 1, status: 1, submittedAt: -1 });
loanApplicationSchema.index({ status: 1, submittedAt: -1 });
loanApplicationSchema.index({ status: 1, disbursementDate: 1 });

export default mongoose.model('LoanApplication', loanApplicationSchema);
