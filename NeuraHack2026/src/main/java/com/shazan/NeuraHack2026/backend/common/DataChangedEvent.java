package com.shazan.NeuraHack2026.backend.common;

/**
 * Published after every ingest, replay, reset, clock change, role toggle or case transition that
 * changes engine input. The intelligence service listens and reruns the ranking (synchronously).
 *
 * @param trigger startup | upload | scenario_b | reset | clock | role_toggle | case_transition | manual
 */
public record DataChangedEvent(String trigger) {
}
