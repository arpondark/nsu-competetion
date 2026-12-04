package com.shazan.NeuraHack2026.backend.ingest;

import java.util.List;

public record IngestResult<T>(List<T> rows, List<IngestReject> rejects) {
    public IngestResult {
        rows = List.copyOf(rows);
        rejects = List.copyOf(rejects);
    }
}
