import mongoose from 'mongoose';

export const section = (fields) => new mongoose.Schema(fields, { _id: false });

const userRef = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

// Submission, approvals and rejection. The first approval belongs to the Branch Manager;
// branchApprovedOnBehalf is true when a Head Office officer gave it instead.
export const approvalFields = {
  submittedBy: userRef, // latest submission
  submittedAt: { type: Date, required: true },
  branchApprovedBy: userRef,
  branchApprovedAt: Date,
  branchApprovedOnBehalf: Boolean,
  approvedBy: userRef,
  approvedAt: Date,
  rejectedBy: userRef,
  rejectedAt: Date,
  rejectedStage: { type: String, enum: ['branch', 'head_office'] },
  rejectionReason: { type: String, trim: true, default: '' }
};

// One entry in the history of a loan application or an Ajo withdrawal.
export const historySchema = section({
  action: { type: String, required: true },
  status: { type: String, required: true }, // status after the action
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  byName: String, // kept as text so the history survives a deleted account
  at: { type: Date, required: true },
  note: String,
  changes: { type: [section({ field: String, from: mongoose.Schema.Types.Mixed, to: mongoose.Schema.Types.Mixed })], default: undefined }
});
