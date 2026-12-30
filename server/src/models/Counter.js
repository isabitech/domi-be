import mongoose from 'mongoose';

// Running numbers for application references, e.g. { _id: 'loan-2026', value: 12 }.
const counterSchema = new mongoose.Schema({
  _id: String,
  value: { type: Number, default: 0 }
});

counterSchema.statics.next = async function next(name) {
  const increment = () => this.findOneAndUpdate({ _id: name }, { $inc: { value: 1 } }, { new: true, upsert: true });
  try {
    return (await increment()).value;
  } catch (error) {
    // Two requests created the counter at the same moment: it exists now.
    if (error.code !== 11000) throw error;
    return (await increment()).value;
  }
};

export default mongoose.model('Counter', counterSchema);
