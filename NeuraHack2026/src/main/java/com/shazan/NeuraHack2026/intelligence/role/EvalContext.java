package com.shazan.NeuraHack2026.intelligence.role;

import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;

import java.time.Instant;

public record EvalContext(Instant now, DataSnapshot data, String policyVersion) {
}
