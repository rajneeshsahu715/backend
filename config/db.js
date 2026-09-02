import mongoose from "mongoose";

export const connectDB = async () => {
  try {
    const mongoUri = process.env.MONGODB_URI;

    if (!mongoUri) {
      throw new Error("MONGODB_URI is not defined in .env");
    }

    const connection = await mongoose.connect(mongoUri);

    console.log(
      "MongoDB Connected Successfully: " +
        connection.connection.host
    );

    return connection;
  } catch (error) {
    console.error(
      "MongoDB Connection Error:",
      error.message
    );

    throw error;
  }
};