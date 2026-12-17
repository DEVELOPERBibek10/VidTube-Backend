import type { MulterError } from "multer";
import { ApiError } from "./ApiError.js";
import { type mongo, type Error as MongooseError } from "mongoose";
import type { HttpError } from "http-errors";
import type { ZodError } from "zod";

export const handleMongoDuplicateKey = (
  err: mongo.MongoServerError
): ApiError => {
  const keyValue: unknown = err.keyValue;
  const keyPattern: unknown = err.keyPattern;
  const source =
    keyValue && typeof keyValue === "object"
      ? keyValue
      : keyPattern && typeof keyPattern === "object"
        ? keyPattern
        : null;

  const duplicatedFields =
    source && !Array.isArray(source)
      ? [...new Set(Object.keys(source))]
      : [];

  if (duplicatedFields.length === 0) {
    return new ApiError(
      409,
      "DUPLICATE_KEY_ERROR",
      "A record with the supplied unique value already exists."
    );
  }

  const parsedErrors: Array<{ field: string; message: string }> =
    duplicatedFields.map((field) => ({
      field,
      message: `${field} must be unique`,
    }));

  return new ApiError(
    409,
    "DUPLICATE_KEY_ERROR",
    `Duplicate value for field(s): ${duplicatedFields.join(", ")}`,
    parsedErrors
  );
};

export const handleMulterError = (err: MulterError): ApiError => {
  let message = err.message || "File upload error";
  if (err.code === "LIMIT_FILE_SIZE")
    message = "File is too large. Max limit is 10MB.";
  if (err.code === "LIMIT_UNEXPECTED_FILE") message = "Unexpected file field.";

  return new ApiError(400, "MULTER_ERROR", message);
};

export const handleCastError = (err: MongooseError.CastError): ApiError => {
  return new ApiError(
    400,
    "CAST_ERROR",
    `Invalid resource identifier: ${err.path}`
  );
};

export const handleParseError = (err: HttpError): ApiError => {
  if (err.type === "entity.parse.failed") {
    return new ApiError(400, "JSON_PARSE_ERROR", "Invalid JSON body provided");
  }
  if (err.type === "entity.too.large") {
    return new ApiError(
      400,
      "PAYLOAD_TOO_LARGE",
      "Payload too large. Max limit is 20KB."
    );
  }
  if (err.type === "encoding.unsupported") {
    return new ApiError(400, "UNSUPPORTED_ENCODING", "Unsupported encoding");
  }
  return new ApiError(400, "PARSE_ERROR", "Failed to parse request body");
};

export const handleMongooseValidationError = (
  error: MongooseError.ValidationError
): ApiError => {
  const messages = Object.values(error.errors)
    .map((err) => err.message)
    .join(",");

  return new ApiError(
    400,
    "VALIDATION_ERROR",
    messages || "Databse validation failed"
  );
};

export const handleZodValidationError = (error: ZodError): ApiError => {
  const validationIssues = error.issues.map((issue) => ({
    field: issue.path.join("."),
    message: issue.message,
  }));

  const summaryMessage = validationIssues
    .map((issue) => `${issue.field}: ${issue.message}`)
    .join(", ");

  return new ApiError(
    400,
    "VALIDATION_ERROR",
    summaryMessage || error.message,
    validationIssues
  );
};
