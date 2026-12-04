package com.shazan.NeuraHack2026.intelligence.orchestrator;

import com.shazan.NeuraHack2026.intelligence.role.Role;

import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;

/** Runtime on/off switch per role. A disabled role is reported as UNAVAILABLE. */
public class RoleToggles {

    private final Map<String, Boolean> enabled = new ConcurrentHashMap<>(Map.of(
            Role.TEMPORAL, true, Role.HYDRAULIC, true, Role.REPORTS, true));

    public boolean isEnabled(String role) {
        return enabled.getOrDefault(role, true);
    }

    public void set(String role, boolean on) {
        if (!enabled.containsKey(role)) {
            throw new IllegalArgumentException("unknown role: " + role);
        }
        enabled.put(role, on);
    }

    public void enableAll() {
        enabled.replaceAll((k, v) -> true);
    }

    public Map<String, Boolean> snapshot() {
        return new TreeMap<>(enabled);
    }
}
