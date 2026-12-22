import path from "node:path";

export const dataDirectory = path.resolve(process.env.DB_DIR || path.join(process.cwd(), "data"));

export const uploadsDirectory = path.resolve(
  process.env.UPLOAD_DIR || (process.env.DB_DIR
    ? path.join(dataDirectory, "uploads")
    : path.join(process.cwd(), "uploads")),
);
