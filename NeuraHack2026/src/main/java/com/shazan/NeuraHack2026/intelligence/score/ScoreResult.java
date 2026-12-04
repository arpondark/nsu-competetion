package com.shazan.NeuraHack2026.intelligence.score;

import com.shazan.NeuraHack2026.intelligence.role.Evidence;

import java.util.List;

public record ScoreResult(double score, List<Evidence> evidence) {
}
