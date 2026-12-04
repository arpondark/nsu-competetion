package com.shazan.NeuraHack2026.backend.ingest;

import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.annotation.JsonNaming;

/** One row that failed format validation and was not loaded. {@code rowNumber} is 1-based, header excluded. */
@JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
public record IngestReject(String fileName, int rowNumber, String reasonCode, String reasonDetail, String rawRow) {
}
