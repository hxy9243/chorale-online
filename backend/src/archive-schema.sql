CREATE TABLE IF NOT EXISTS archive_score (
    id text PRIMARY KEY,
    title text NOT NULL,
    movement_title text NOT NULL,
    composer text NOT NULL,
    arranger text NOT NULL,
    instruments text NOT NULL,
    year text NOT NULL,
    musical_key text NOT NULL,
    opus text NOT NULL,
    work_number text NOT NULL,
    era text NOT NULL,
    time_signatures text NOT NULL,
    license_conflict text NOT NULL CHECK (license_conflict IN ('true', 'false', 'unknown')),
    source text NOT NULL DEFAULT '',
    license text NOT NULL DEFAULT '',
    source_url text NOT NULL DEFAULT '',
    source_ref text NOT NULL DEFAULT '',
    source_path text NOT NULL DEFAULT '',
    license_url text NOT NULL DEFAULT '',
    attribution text NOT NULL DEFAULT '',
    imported_at timestamptz,
    search_text text NOT NULL,
    row_num integer,
    document tsvector GENERATED ALWAYS AS (to_tsvector('simple', search_text)) STORED,
    document_length integer GENERATED ALWAYS AS (cardinality(string_to_array(search_text, ' '))) STORED
);

ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS attribution jsonb;

CREATE INDEX IF NOT EXISTS archive_score_document_idx ON archive_score USING gin (document);
CREATE UNIQUE INDEX IF NOT EXISTS archive_score_row_num_idx ON archive_score (row_num) WHERE row_num IS NOT NULL;

CREATE TABLE IF NOT EXISTS archive_info (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    source text NOT NULL CHECK (source IN ('openmusic', 'pdmx', 'mixed', 'curated')),
    count integer NOT NULL CHECK (count > 0),
    average_length double precision NOT NULL CHECK (average_length > 0)
);

CREATE TABLE IF NOT EXISTS archive_term (
    term text PRIMARY KEY,
    document_count integer NOT NULL CHECK (document_count > 0)
);

CREATE TABLE IF NOT EXISTS archive_score_file (
    id text PRIMARY KEY REFERENCES archive_score(id) ON DELETE CASCADE,
    mxl bytea NOT NULL,
    abc text
);
