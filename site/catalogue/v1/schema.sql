CREATE TABLE IF NOT EXISTS publications (
  id VARCHAR(128) NOT NULL,
  title VARCHAR(1000) NOT NULL,
  title_search VARCHAR(4000) NOT NULL,
  aliases_json TEXT NULL,
  publisher VARCHAR(1000) NULL,
  status VARCHAR(128) NULL,
  summary VARCHAR(1000) NULL,
  source VARCHAR(32) NOT NULL DEFAULT 'mainstream',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_publications_title_search (title_search(191))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS editions (
  id VARCHAR(128) NOT NULL,
  publication_id VARCHAR(128) NOT NULL,
  label VARCHAR(1000) NOT NULL,
  language VARCHAR(64) NOT NULL,
  market VARCHAR(64) NULL,
  status VARCHAR(128) NULL,
  issn VARCHAR(16) NULL,
  issn_l VARCHAR(16) NULL,
  PRIMARY KEY (id),
  KEY idx_editions_publication (publication_id),
  CONSTRAINT fk_editions_publication FOREIGN KEY (publication_id) REFERENCES publications (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS issues (
  id VARCHAR(128) NOT NULL,
  publication_id VARCHAR(128) NOT NULL,
  edition_id VARCHAR(128) NOT NULL,
  number VARCHAR(64) NULL,
  volume VARCHAR(64) NULL,
  cover_date VARCHAR(32) NULL,
  cover_label VARCHAR(1000) NOT NULL,
  date_precision VARCHAR(16) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  status VARCHAR(128) NOT NULL,
  summary VARCHAR(1000) NULL,
  PRIMARY KEY (id),
  KEY idx_issues_publication (publication_id),
  KEY idx_issues_edition (edition_id),
  CONSTRAINT fk_issues_publication FOREIGN KEY (publication_id) REFERENCES publications (id),
  CONSTRAINT fk_issues_edition FOREIGN KEY (edition_id) REFERENCES editions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
