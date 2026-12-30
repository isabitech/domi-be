import mongoose from 'mongoose';
import softDelete from './softDelete.js';
import { AJO_TYPES } from '../constants/clientTypes.js';

const text = (label) => ({ type: String, required: [true, `${label} is required`], trim: true });

const ajoClientSchema = new mongoose.Schema({
  clientName: text('Client name'),
  phone: text('Phone number'),
  residentialAddress: text('Residential address'),
  averageContribution: { type: Number, required: true, min: 0 },
  nextOfKinName: text('Next-of-kin name'),
  nextOfKinPhone: text('Next-of-kin phone number'),
  nextOfKinAddress: text('Next-of-kin address'),
  // Records made before these fields were added do not have them.
  ajoType: { type: String, enum: AJO_TYPES },
  joiningDate: { type: String, default: null }, // calendar day, YYYY-MM-DD
  boInCharge: { type: String, trim: true, default: '' }, // Banking Officer
  bmInCharge: { type: String, trim: true, default: '' }, // Branch Manager
  photo: { type: mongoose.Schema.Types.ObjectId, ref: 'Photo', default: null },
  branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

ajoClientSchema.plugin(softDelete);
ajoClientSchema.index({ branch: 1, createdAt: -1 });
ajoClientSchema.index({ branch: 1, phone: 1 });

export default mongoose.model('AjoClient', ajoClientSchema);
