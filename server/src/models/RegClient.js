import mongoose from 'mongoose';
import softDelete from './softDelete.js';
import { MOVE_REASONS } from '../constants/clientTypes.js';

const text = { type: String, required: true, trim: true };
const amount = { type: Number, required: true, min: 0 };
const ref = (model) => ({ type: mongoose.Schema.Types.ObjectId, ref: model });

// A client moved out of the active Loan Clients, with the financial position at that time.
const regClientSchema = new mongoose.Schema({
  clientName: text,
  phone: text,
  residentialAddress: text,
  guarantorName: text,
  guarantorPhone: text,
  guarantorAddress: text,
  reason: { type: String, enum: MOVE_REASONS, required: true },
  savingsAmount: amount,
  loanAmount: amount,
  boInCharge: text,
  bmInCharge: text,
  // The loan client record this one came from. It is kept, hidden from Loan Clients.
  sourceClient: { ...ref('Client'), default: null },
  branch: { ...ref('Branch'), required: true },
  createdBy: ref('User'),
  updatedBy: ref('User')
}, { timestamps: true });

regClientSchema.plugin(softDelete);
regClientSchema.index({ branch: 1, createdAt: -1 });

export default mongoose.model('RegClient', regClientSchema);
