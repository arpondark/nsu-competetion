package com.shazan.NeuraHack2026.backend.common;

import java.util.Set;

/** Values of the X-Role header, used as the audit actor. Not security (authentication is out of scope). */
public final class Roles {
    public static final String HEADER = "X-Role";
    public static final String COORDINATOR = "coordinator";
    public static final String CREW_LEAD = "crew_lead";
    public static final String NRW_ANALYST = "nrw_analyst";
    public static final String SYSTEM = "system";
    public static final Set<String> ALL = Set.of(COORDINATOR, CREW_LEAD, NRW_ANALYST, SYSTEM);

    private Roles() {
    }

    public static String resolve(String header) {
        if (header == null || header.isBlank()) {
            return COORDINATOR;
        }
        String r = header.trim().toLowerCase();
        if (!ALL.contains(r)) {
            throw ApiException.badRequest("X-Role must be one of " + ALL);
        }
        return r;
    }
}
