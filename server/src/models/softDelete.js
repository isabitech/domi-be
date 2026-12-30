import mongoose from 'mongoose';

/**
 * Recycle Bin support. Deleted records keep their data and branch but disappear from every
 * find, count and aggregate on the model. A query that mentions `deletedAt` itself is left
 * alone, which is how the Recycle Bin reads them.
 */
export default function softDelete(schema) {
  schema.add({
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  });
  schema.index({ branch: 1, deletedAt: 1 });

  schema.pre([/^find/, 'countDocuments', 'distinct'], function hideDeleted() {
    if (!('deletedAt' in this.getFilter())) this.where({ deletedAt: null });
  });

  schema.pre('aggregate', function hideDeleted() {
    const first = this.pipeline()[0]?.$match;
    if (!first || !('deletedAt' in first)) this.pipeline().unshift({ $match: { deletedAt: null } });
  });

  // updateOne is used so that old records with missing fields can still be deleted and restored.
  schema.statics.moveToBin = function moveToBin(id, userId) {
    return this.updateOne({ _id: id, deletedAt: null }, { $set: { deletedAt: new Date(), deletedBy: userId } });
  };
  schema.statics.restoreFromBin = function restoreFromBin(id, userId) {
    return this.updateOne(
      { _id: id, deletedAt: { $ne: null } },
      { $set: { deletedAt: null, deletedBy: null, updatedBy: userId } }
    );
  };
}
