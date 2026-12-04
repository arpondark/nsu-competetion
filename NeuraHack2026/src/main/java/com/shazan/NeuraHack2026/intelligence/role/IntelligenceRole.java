package com.shazan.NeuraHack2026.intelligence.role;

public interface IntelligenceRole {

    /** temporal | hydraulic | reports */
    String name();

    RoleResult evaluate(String dmaId, EvalContext ctx);
}
