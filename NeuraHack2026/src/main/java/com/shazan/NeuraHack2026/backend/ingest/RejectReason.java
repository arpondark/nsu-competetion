package com.shazan.NeuraHack2026.backend.ingest;

/** Reject reason codes (BACKEND.md section 7). */
public final class RejectReason {
    public static final String PARSE_ERROR = "PARSE_ERROR";
    public static final String SCHEMA_REQUIRED = "SCHEMA_REQUIRED";
    public static final String SCHEMA_TYPE = "SCHEMA_TYPE";
    public static final String SCHEMA_MINIMUM = "SCHEMA_MINIMUM";
    public static final String SCHEMA_ENUM = "SCHEMA_ENUM";
    public static final String SCHEMA_FORMAT = "SCHEMA_FORMAT";
    public static final String SCHEMA_PATTERN = "SCHEMA_PATTERN";
    public static final String SCHEMA_MAX_LENGTH = "SCHEMA_MAX_LENGTH";
    public static final String EMPTY_ID = "EMPTY_ID";
    public static final String UNKNOWN_DMA = "UNKNOWN_DMA";
    public static final String NIGHT_FLOW_ABOVE_AVG_INFLOW = "NIGHT_FLOW_ABOVE_AVG_INFLOW";
    public static final String UNKNOWN_ENTITY = "UNKNOWN_ENTITY";

    private RejectReason() {
    }
}
