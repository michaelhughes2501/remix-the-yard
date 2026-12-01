-- The Yard: keep uploaded files in Neon Object Storage instead of the database.
-- storage_key is the object's key in the bucket (STORAGE_BUCKET, "uploads" by
-- default). For a file kept there, file_data holds only its data URL header
-- (such as "data:image/png;base64,") so the file comes back exactly as it was
-- uploaded. Rows without a storage_key still keep the whole file in file_data.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS storage_key text;
