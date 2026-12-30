import mongoose from 'mongoose';
import softDelete, { hideWhenSet } from './softDelete.js';
import { GENDERS, LOAN_TYPES } from '../constants/loanTypes.js';

const clientSchema = new mongoose.Schema({
  union: {
    type: String,
    required: [true, 'Union is required'],
    trim: true
  },
  clientName: {
    type: String,
    required: [true, 'Client name is required'],
    trim: true
  },
  clientPhone: {
    type: String,
    required: [true, 'Client phone is required'],
    trim: true
  },
  clientNickName: {
    type: String,
    trim: true,
    default: ''
  },
  guarantorName: {
    type: String,
    required: [true, 'Guarantor name is required'],
    trim: true
  },
  guarantorPhone: {
    type: String,
    required: [true, 'Guarantor phone is required'],
    trim: true
  },
  guarantorNickName: {
    type: String,
    trim: true,
    default: ''
  },
  partnerReferrerName: {
    type: String,
    required: [true, 'Partner/Referrer name is required'],
    trim: true
  },
  partnerReferrerPhone: {
    type: String,
    required: [true, 'Partner/Referrer phone is required'],
    trim: true
  },
  partnerReferrerNickName: {
    type: String,
    trim: true,
    default: ''
  },
  status: {
    type: String,
    enum: ['active', 'inactive'],
    default: 'active'
  },
  clientCategory: {
    type: String,
    enum: ['loan_only', 'savings_only', 'loan_and_savings'],
    trim: true,
    default: undefined
  },
  // Added later: optional because older records do not have them.
  clientAddress: {
    type: String,
    trim: true,
    default: ''
  },
  guarantorAddress: {
    type: String,
    trim: true,
    default: ''
  },
  gender: {
    type: String,
    enum: GENDERS,
    default: undefined
  },
  loanType: {
    type: String,
    enum: LOAN_TYPES,
    default: undefined
  },
  boInCharge: { // Banking Officer
    type: String,
    trim: true,
    default: ''
  },
  bmInCharge: { // Branch Manager
    type: String,
    trim: true,
    default: ''
  },
  movedToReg: { // set while the client is in Reg Clients
    type: mongoose.Schema.Types.ObjectId,
    ref: 'RegClient',
    default: null
  },
  dueDate: {
    type: Date,
    default: null
  },
  disbursementDate: {
    type: Date,
    default: null
  },
  branch: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Branch',
    required: true
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

clientSchema.plugin(softDelete);
hideWhenSet(clientSchema, 'movedToReg');
clientSchema.index({ branch: 1, createdAt: -1 });
clientSchema.index({ branch: 1, status: 1 });
clientSchema.index({ branch: 1, clientPhone: 1 });
clientSchema.index({
  union: 'text',
  clientName: 'text',
  clientPhone: 'text',
  clientNickName: 'text',
  guarantorName: 'text',
  guarantorPhone: 'text',
  guarantorNickName: 'text',
  partnerReferrerName: 'text',
  partnerReferrerPhone: 'text',
  partnerReferrerNickName: 'text'
});

export default mongoose.model('Client', clientSchema);
