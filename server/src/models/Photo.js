import mongoose from 'mongoose';

// Client photographs. Kept apart from the records so that lists never load image data.
const photoSchema = new mongoose.Schema({
  data: { type: Buffer, required: true },
  contentType: { type: String, required: true },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

export default mongoose.model('Photo', photoSchema);
