import mongoose from "mongoose";
import { MongoErrorLabel, MongoServerError } from "mongodb";

export async function executeTransaction<T>(
  transactionFn: (session: mongoose.ClientSession) => Promise<T>,
  options?: {
    maxRetries?: number;
    retryDelay?: number;
  }
): Promise<T> {
  const { maxRetries = 3, retryDelay = 1000 } = options || {};

  if (!Number.isInteger(maxRetries) || maxRetries < 0) {
    throw new RangeError("maxRetries must be a non-negative integer");
  }

  let retries = 0;
  while (true) {
    let session: mongoose.ClientSession | undefined;
    try {
      const activeSession = await mongoose.startSession();
      session = activeSession;
      return await activeSession.withTransaction(
        () => transactionFn(activeSession),
        {
          readPreference: "primary",
          readConcern: { level: "snapshot" },
          writeConcern: { w: "majority" },
        }
      );
    } catch (error: unknown) {
      if (
        !(error instanceof MongoServerError) ||
        !isRetryableError(error) ||
        retries >= maxRetries
      ) {
        throw error;
      }

      console.error(
        `Transaction attempt ${retries + 1} failed, reason: ${error.message}, Retrying...`
      );
    } finally {
      await session?.endSession();
    }

    retries++;
    await delay(retryDelay * retries);
  }
}

function isRetryableError(error: MongoServerError): boolean {
  if (error.hasErrorLabel(MongoErrorLabel.TransientTransactionError)) {
    return true;
  }

  const retryableCodes = [
    112, // WriteConflict
    251, // TransactionAborted
    11600, // InterruptedAtShutdown
    11602, // InterruptedDueToReplStateChange
  ];
  return retryableCodes.includes(Number(error.code));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
